package main

import (
	"context"
	"log"
	"os"

	"example.com/anna-mini-notes-summarizer/internal/protocol"
)

func main() {
	logger := log.New(os.Stderr, "mini-notes-summarizer: ", log.LstdFlags)
	logger.Println("started")

	server := protocol.NewServer(os.Stdout, logger)
	if err := server.Serve(context.Background(), os.Stdin); err != nil {
		logger.Printf("stopped with error: %v", err)
		os.Exit(1)
	}
	logger.Println("stopped")
}
