package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"

	"grpc/consumer"
	"grpc/ingester"
	"grpc/orchestrator"
)

type runPayload struct {
	TeamId   string `json:"team_id"`
	Image    string `json:"image"`
	SubmitId string `json:"submit_id"`
}

type engineServer struct {
	orch *orchestrator.Orchestrator
}

func main() {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	redisAddr := getEnv("REDIS_ADDR", "localhost:6379")
	pgConnStr := getEnv("DATABASE_URL", "postgres://postgres:postgres@localhost:5432/benchmark_db?sslmode=disable")
	brokers := []string{getEnv("KAFKA_BROKERS", "localhost:9092")}
	port := getEnv("PORT", getEnv("ORCHESTRATOR_PORT", "50052"))

	// 1. Ingester Daemon (gRPC on :50051)
	go func() {
		log.Println("🚀 Starting Ingester gRPC Daemon on :50051...")
		if err := ingester.StartIngesterServer(":50051", brokers); err != nil {
			log.Fatalf("Ingester service crashed: %v", err)
		}
	}()

	// 2. Consumer Daemon (Kafka -> Postgres, Redis)
	go func() {
		log.Println("📥 Starting Consumer Daemon (Kafka -> Postgres, Redis)...")
		if err := consumer.StartConsumerService(ctx, brokers, pgConnStr, redisAddr); err != nil {
			log.Fatalf("Consumer service crashed: %v", err)
		}
	}()

	// 3. Orchestrator Service (:50052)
	server := &engineServer{
		orch: orchestrator.NewOrchestrator(),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("POST /run", server.handleRun)
	mux.HandleFunc("POST /api/run", server.handleRun)
	mux.HandleFunc("POST /api/submit", server.handleRun)
	mux.HandleFunc("GET /status/{id}", server.handleStatus)
	mux.HandleFunc("GET /api/status/{id}", server.handleStatus)

	log.Printf("⚡ Engine Orchestrator listening on :%s", port)
	if err := http.ListenAndServe(":"+port, mux); err != nil {
		log.Fatal(err)
	}
}

func (s *engineServer) handleRun(w http.ResponseWriter, r *http.Request) {
	var payload runPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	teamID := payload.TeamId
	if teamID == "" {
		teamID = "anonymous"
	}
	image := payload.Image
	if image == "" {
		image = "mock-exchange:latest"
	}

	req := &orchestrator.Submission{
		TeamID:   teamID,
		Image:    image,
		SubmitId: payload.SubmitId,
	}

	run := s.orch.HandleCreateRun(req)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"run_id":      run.RunID,
		"expose_port": run.ExposePort,
		"status":      "run created",
	})
}

func (s *engineServer) handleStatus(w http.ResponseWriter, r *http.Request) {
	s.orch.HandleGetStatus(w, r)
}

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}
