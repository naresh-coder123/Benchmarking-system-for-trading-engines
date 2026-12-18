package ingester

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"sync"

	"github.com/HdrHistogram/hdrhistogram-go"
	"github.com/twmb/franz-go/pkg/kgo"
	"google.golang.org/grpc"

	pb "grpc/proto"
)

type WorkerState struct {
	LastAcks      uint64
	LastTimestamp int64
}

type RunState struct {
	TeamID          string
	StartTime       int64
	EndTime         int64
	ActiveWorkers   int                     // Decrements to 0 when all 10 workers disconnect
	MasterHistogram *hdrhistogram.Histogram // The shared master histogram for the run
}

type ProcessedMetricEvent struct {
	RunID     string  `json:"run_id"`
	TeamID    string  `json:"team_id"`
	WorkerID  string  `json:"worker_id"`
	Timestamp int64   `json:"timestamp_ns"`
	TPS       float64 `json:"tps"`
	P50Micro  int64   `json:"p50_us"`
	P90Micro  int64   `json:"p90_us"` // Changed to int64
	P99Micro  int64   `json:"p99_us"`
	TotalSent uint64  `json:"total_sent"`
	TotalAcks uint64  `json:"total_acks"`
	Score     float64 `json:"score"` // Kept as float64 (Numeric mapping)
}

type RunResultEvent struct {
	RunID       string  `json:"run_id"`
	TeamID      string  `json:"team_id"`
	Status      string  `json:"status"`      // COMPLETED, FAILED
	Correctness string  `json:"correctness"` // PASS, FAIL
	FinalScore  float64 `json:"final_score"`
	FinalTPS    float64 `json:"final_tps"`
	P99Micro    int64   `json:"p99_us"`
}

type IngesterServer struct {
	pb.UnimplementedTelemetryIngesterServer
	kafkaClient  *kgo.Client
	workerStates map[string]*WorkerState // Key: "team_id-run_id-worker_id"
	runStates    map[string]*RunState    // Key: "run_id"
	mu           sync.Mutex
}

func NewIngesterServer(brokers []string) (*IngesterServer, error) {
	kClient, err := kgo.NewClient(
		kgo.SeedBrokers(brokers...),
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create Redpanda client: %w", err)
	}

	return &IngesterServer{
		kafkaClient:  kClient,
		workerStates: make(map[string]*WorkerState),
		runStates:    make(map[string]*RunState),
		mu:           sync.Mutex{},
	}, nil
}

func (s *IngesterServer) StreamMetrics(stream pb.TelemetryIngester_StreamMetricsServer) error {
	var localWorkerKey string
	var localRunID string
	var identifiersBound bool

	// 💥 FIX 3: Defer cleanup logic executes on ANY return path (clean close or network error)
	defer func() {
		if !identifiersBound {
			return // Stream failed before processing any packets
		}

		s.mu.Lock()
		ws := s.workerStates[localWorkerKey]
		rs := s.runStates[localRunID]

		if ws != nil && rs != nil {
			rs.ActiveWorkers--
			delete(s.workerStates, localWorkerKey) // Clear worker tracking slot

			log.Printf("⚠️ [Stream Terminated] Run: %s | Worker: %s | Remaining Active: %d",
				localRunID, localWorkerKey, rs.ActiveWorkers)

			// 🏆 Handle final accounting block safely when the last worker thread detaches
			if rs.ActiveWorkers == 0 {
				durationSec := float64(rs.EndTime-rs.StartTime) / 1e9
				if durationSec <= 0 {
					durationSec = 1.0
				}

				finalTPS := float64(rs.MasterHistogram.TotalCount()) / durationSec
				p99UsRaw := float64(rs.MasterHistogram.ValueAtQuantile(99.0)) / 1000.0
				p99Ms := p99UsRaw / 1000.0
				if p99Ms <= 0 {
					p99Ms = 0.01
				}

				runResult := RunResultEvent{
					RunID:       localRunID,
					TeamID:      rs.TeamID,
					Status:      "COMPLETED",
					Correctness: "PASS",
					FinalScore:  finalTPS / p99Ms,
					FinalTPS:    finalTPS,
					P99Micro:    int64(p99UsRaw), // Casted value to drop decimals
				}

				payload, _ := json.Marshal(runResult)
				_ = s.kafkaClient.ProduceSync(context.Background(), &kgo.Record{
					Topic: "run-results",
					Key:   []byte(rs.TeamID),
					Value: payload,
				})

				log.Printf("🏆 [Run Fully Completed] Team: %s | Unified Score: %.2f | Global TPS: %.2f | Master p99: %d µs",
					rs.TeamID, runResult.FinalScore, finalTPS, runResult.P99Micro)

				delete(s.runStates, localRunID) // Purge shared run context cache safely
			}
		}
		s.mu.Unlock()
	}()

	for {
		snapshot, err := stream.Recv()
		if err == io.EOF {
			// Clean close path: simply exit the loop. The deferred function handle will commit state cleanup.
			return stream.SendAndClose(&pb.IngestAck{Success: true, Message: "Stream closed cleanly"})
		}
		// 💥 FIX 1: If context deadline hits or client aborts, loop exits here.
		// The deferred function will still execute and cleanly decrement ActiveWorkers.
		if err != nil {
			log.Printf("🔌 Worker stream broken abruptly: %v", err)
			return err
		}

		// Bind variables to this thread's scope once on the very first packet arrival
		if !identifiersBound {
			localRunID = snapshot.RunId
			localWorkerKey = snapshot.TeamId + "-" + snapshot.RunId + "-" + snapshot.WorkerId
			identifiersBound = true
		}

		hist, err := hdrhistogram.Decode(snapshot.HdrHistogramBlob)
		if err != nil {
			log.Printf("failed to decode snapshot bytes: %v", err)
			continue
		}

		s.mu.Lock()
		rs, runExists := s.runStates[localRunID]
		if !runExists {
			rs = &RunState{
				TeamID:          snapshot.TeamId,
				StartTime:       snapshot.TimestampNs,
				ActiveWorkers:   0,
				MasterHistogram: hdrhistogram.New(1, 3600000000, 3),
			}
			s.runStates[localRunID] = rs
		}

		ws, workerExists := s.workerStates[localWorkerKey]
		if !workerExists {
			ws = &WorkerState{
				LastAcks:      snapshot.TotalAcks,
				LastTimestamp: snapshot.TimestampNs,
			}
			s.workerStates[localWorkerKey] = ws
			rs.ActiveWorkers++
		}

		deltaAcks := snapshot.TotalAcks - ws.LastAcks
		deltaTimeSec := float64(snapshot.TimestampNs-ws.LastTimestamp) / 1e9
		if deltaTimeSec <= 0 {
			deltaTimeSec = 1.0
		}
		rollingTPS := float64(deltaAcks) / deltaTimeSec

		rs.MasterHistogram.Merge(hist)
		if snapshot.TimestampNs > rs.EndTime {
			rs.EndTime = snapshot.TimestampNs
		}

		ws.LastAcks = snapshot.TotalAcks
		ws.LastTimestamp = snapshot.TimestampNs
		s.mu.Unlock()

		p50UsRaw := float64(hist.ValueAtQuantile(50.0)) / 1000.0
		p90UsRaw := float64(hist.ValueAtQuantile(90.0)) / 1000.0
		p99UsRaw := float64(hist.ValueAtQuantile(99.0)) / 1000.0
		p99Ms := p99UsRaw / 1000.0
		if p99Ms <= 0 {
			p99Ms = 0.01
		}

		event := ProcessedMetricEvent{
			RunID:     snapshot.RunId,
			TeamID:    snapshot.TeamId,
			WorkerID:  snapshot.WorkerId,
			Timestamp: snapshot.TimestampNs,
			TPS:       rollingTPS,
			P50Micro:  int64(p50UsRaw),
			P90Micro:  int64(p90UsRaw), // Casted to int64 to cleanly drop decimals
			P99Micro:  int64(p99UsRaw),
			TotalSent: snapshot.TotalSent,
			TotalAcks: snapshot.TotalAcks,
			Score:     rollingTPS / p99Ms,
		}

		payload, _ := json.Marshal(event)
		s.kafkaClient.Produce(context.Background(), &kgo.Record{
			Topic: "telemetry-metrics",
			Key:   []byte(snapshot.TeamId),
			Value: payload,
		}, nil)
		log.Printf("[Ingest] Team: %-10s | TPS: %6.1f | p50: %d µs | p90: %d µs | p99: %d µs | Score: %8.2f",
			event.TeamID, event.TPS, event.P50Micro, event.P90Micro, event.P99Micro, event.Score)
	}
}

func StartIngesterServer(port string, kafkaBrokers []string) error {
	lis, err := net.Listen("tcp", port)
	if err != nil {
		return fmt.Errorf("failed to listen on %s: %w", port, err)
	}

	server, err := NewIngesterServer(kafkaBrokers)
	if err != nil {
		return fmt.Errorf("failed to setup ingester server: %w", err)
	}

	grpcServer := grpc.NewServer()
	pb.RegisterTelemetryIngesterServer(grpcServer, server)

	log.Printf("Telemetry Ingester Daemon running on gRPC port %s...", port)
	return grpcServer.Serve(lis)
}
