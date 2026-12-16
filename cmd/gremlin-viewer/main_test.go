package main

import "testing"

func TestValidateLoopbackAddr(t *testing.T) {
	good := []string{"127.0.0.1:8765", "127.0.0.1:0", "localhost:8765", "[::1]:8765"}
	for _, addr := range good {
		if err := validateLoopbackAddr(addr); err != nil {
			t.Errorf("validateLoopbackAddr(%q) = %v, want nil", addr, err)
		}
	}
	bad := []string{"0.0.0.0:8765", ":8765", "192.168.1.10:8765", "not-an-addr"}
	for _, addr := range bad {
		if err := validateLoopbackAddr(addr); err == nil {
			t.Errorf("validateLoopbackAddr(%q) = nil, want error", addr)
		}
	}
}
