package main

import (
	"os/exec"
	"syscall"
)

func protectChild(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL} }
