//go:build !linux

package main

import "os/exec"

func protectChild(c *exec.Cmd) {}
