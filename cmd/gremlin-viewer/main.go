package main

import (
	"context"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"time"

	"github.com/jbrusegaard/Graph-Visualizer/internal/gremlin"
	"github.com/jbrusegaard/Graph-Visualizer/internal/server"
	"github.com/jbrusegaard/Graph-Visualizer/web"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8765", "loopback address to listen on")
	noOpen := flag.Bool("no-open", false, "do not open the browser")
	gremlinURL := flag.String("url", "", "optional Gremlin server URL to prefill in the UI")
	flag.Parse()

	if err := validateLoopbackAddr(*addr); err != nil {
		log.Fatal(err)
	}
	ui, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		log.Fatal(err)
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	srv := server.New(ui, server.WithDialer(func(ctx context.Context, cfg gremlin.Config) (server.Backend, error) {
		return gremlin.Dial(ctx, cfg)
	}))
	listenURL := "http://" + ln.Addr().String() + "/"
	if *gremlinURL != "" {
		listenURL += "?url=" + url.QueryEscape(*gremlinURL)
	}
	fmt.Println("gremlin-viewer listening on", listenURL)
	if !*noOpen {
		go func() {
			time.Sleep(100 * time.Millisecond)
			openBrowser(listenURL)
		}()
	}
	if err := http.Serve(ln, srv.Handler()); err != nil {
		log.Fatal(err)
	}
}

func validateLoopbackAddr(addr string) error {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("invalid --addr %q: %w", addr, err)
	}
	switch host {
	case "127.0.0.1", "localhost", "::1":
		return nil
	}
	return fmt.Errorf("--addr must bind to loopback (127.0.0.1, localhost or ::1); got %q", host)
}

func openBrowser(u string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", u)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", u)
	default:
		cmd = exec.Command("xdg-open", u)
	}
	_ = cmd.Start()
}
