package validator

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"time"

	"github.com/gorilla/websocket"
)

// --- JSON Schema Structures ---

type OrderPayload struct {
	OrderID    string  `json:"order_id"`
	OwnerID    string  `json:"owner_id"`
	Instrument string  `json:"instrument"`
	Type       string  `json:"type"` // "LIMIT" or "MARKET"
	Side       string  `json:"side"` // "BUY" or "SELL"
	Price      float64 `json:"price,omitempty"`
	Quantity   int64   `json:"quantity"`
	Timestamp  string  `json:"timestamp"`
}

type Operation struct {
	Op      string        `json:"op"` // "NEW_ORDER" or "CANCEL_ORDER"
	Order   *OrderPayload `json:"order,omitempty"`
	OrderID string        `json:"order_id,omitempty"` // Used for cancel operations
}

type ExpectedOutput struct {
	OrderID      string   `json:"order_id"`
	Status       string   `json:"status"`
	MatchedWith  *string  `json:"matched_with"`
	ExecPrice    *float64 `json:"exec_price"`
	ExecQty      int64    `json:"exec_qty"`
	RemainingQty int64    `json:"remaining_qty"`
	Reason       string   `json:"reason,omitempty"`
}

type TestCase struct {
	TestID     string           `json:"test_id"`
	Name       string           `json:"name"`
	Purpose    string           `json:"purpose"`
	Operations []Operation      `json:"operations"`
	Expected   []ExpectedOutput `json:"expected_output"`
}

type TestSuiteFile struct {
	SchemaVersion string     `json:"schema_version"`
	SuiteName     string     `json:"suite_name"`
	Tests         []TestCase `json:"tests"`
}

type ActualOutput struct {
	OrderID      string   `json:"order_id"`
	Status       string   `json:"status"`
	MatchedWith  *string  `json:"matched_with"`
	ExecPrice    *float64 `json:"exec_price"`
	ExecQty      int64    `json:"exec_qty"`
	RemainingQty int64    `json:"remaining_qty"`
	Reason       string   `json:"reason,omitempty"`
}

// --- Validator Engine ---

type Validator struct {
	targetURL string
	timeout   time.Duration
}

func NewValidator(targetURL string, timeout time.Duration) *Validator {
	return &Validator{targetURL: targetURL, timeout: timeout}
}

func (v *Validator) RunSuite(filename string) bool {
	file, err := os.Open(filename)
	if err != nil {
		log.Fatalf("Failed to open test suite file: %v", err)
	}
	defer file.Close()

	bytesData, _ := io.ReadAll(file)
	var suite TestSuiteFile
	if err := json.Unmarshal(bytesData, &suite); err != nil {
		log.Fatalf("Failed to parse JSON test suite: %v", err)
	}

	fmt.Printf("==================================================\n")
	fmt.Printf(" RUNNING SUITE: %s (%d Tests)\n", suite.SuiteName, len(suite.Tests))
	fmt.Printf("==================================================\n")

	allPassed := true
	for _, tc := range suite.Tests {
		if passed := v.runTestCase(tc); passed {
			fmt.Printf("[PASSED] %s - %s\n", tc.TestID, tc.Name)
		} else {
			fmt.Printf("[FAILED] %s - %s\n", tc.TestID, tc.Name)
			allPassed = false
			break // Fail-fast on first failure
		}
	}
	return allPassed
}

func (v *Validator) runTestCase(tc TestCase) bool {
	dialer := websocket.Dialer{HandshakeTimeout: 5 * time.Second}
	conn, _, err := dialer.Dial(v.targetURL, nil)
	if err != nil {
		log.Printf("[%s] Connection error: %v", tc.TestID, err)
		return false
	}
	defer conn.Close()

	if tcpConn, ok := conn.UnderlyingConn().(*net.TCPConn); ok {
		_ = tcpConn.SetNoDelay(true)
	}

	var totalExpectedOutputs []ExpectedOutput

	// 1. Send all operations sequentially
	for _, op := range tc.Operations {
		_ = conn.SetWriteDeadline(time.Now().Add(v.timeout))
		payload, _ := json.Marshal(op)

		if err := conn.WriteMessage(websocket.TextMessage, payload); err != nil {
			log.Printf("[%s] Write error: %v", tc.TestID, err)
			return false
		}
	}

	// 2. Read all expected response lines (one operation can produce multiple output rows/fills)
	for i := 0; i < len(tc.Expected); i++ {
		_ = conn.SetReadDeadline(time.Now().Add(v.timeout))
		_, respBytes, err := conn.ReadMessage()
		if err != nil {
			log.Printf("[%s] Read timeout or error at output index %d: %v", tc.TestID, i, err)
			return false
		}

		var actual ActualOutput
		if err := json.Unmarshal(respBytes, &actual); err != nil {
			log.Printf("[%s] Invalid JSON response format: %s", tc.TestID, string(respBytes))
			return false
		}
		totalExpectedOutputs = append(totalExpectedOutputs, actualToExpected(actual))
	}

	// 3. Compare full array of actual vs expected outputs
	for idx, expected := range tc.Expected {
		actual := totalExpectedOutputs[idx]
		if match, reason := compareOutputs(expected, actual); !match {
			log.Printf("[%s] Mismatch at output index %d: %s", tc.TestID, idx, reason)
			log.Printf("  Expected: %+v", expected)
			log.Printf("  Actual:   %+v", actual)
			return false
		}
	}

	return true
}

func actualToExpected(a ActualOutput) ExpectedOutput {
	return ExpectedOutput{
		OrderID:      a.OrderID,
		Status:       a.Status,
		MatchedWith:  a.MatchedWith,
		ExecPrice:    a.ExecPrice,
		ExecQty:      a.ExecQty,
		RemainingQty: a.RemainingQty,
		Reason:       a.Reason,
	}
}

func compareOutputs(exp ExpectedOutput, act ExpectedOutput) (bool, string) {
	if exp.OrderID != act.OrderID {
		return false, fmt.Sprintf("OrderID mismatch (expected %s, got %s)", exp.OrderID, act.OrderID)
	}
	if exp.Status != act.Status {
		return false, fmt.Sprintf("Status mismatch (expected %s, got %s)", exp.Status, act.Status)
	}
	if exp.RemainingQty != act.RemainingQty {
		return false, fmt.Sprintf("RemainingQty mismatch (expected %d, got %d)", exp.RemainingQty, act.RemainingQty)
	}
	if exp.ExecQty != act.ExecQty {
		return false, fmt.Sprintf("ExecQty mismatch (expected %d, got %d)", exp.ExecQty, act.ExecQty)
	}
	if (exp.MatchedWith == nil) != (act.MatchedWith == nil) || (exp.MatchedWith != nil && *exp.MatchedWith != *act.MatchedWith) {
		return false, fmt.Sprintf("MatchedWith mismatch")
	}
	if (exp.ExecPrice == nil) != (act.ExecPrice == nil) || (exp.ExecPrice != nil && *exp.ExecPrice != *act.ExecPrice) {
		return false, fmt.Sprintf("ExecPrice mismatch")
	}
	return true, ""
}

func main() {
	validator := NewValidator("ws://localhost:8080/ws", 2*time.Second)
	success := validator.RunSuite("test_case.json")
	if !success {
		os.Exit(1)
	}
	fmt.Println("ALL GOLDEN CORRECTNESS TESTS PASSED SUCCESSFULY!")
}
