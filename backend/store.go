package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

type vault struct {
	dir string
	box cipher.AEAD
}

func openVault(dir string) (*vault, error) {
	if dir == "" || !filepath.IsAbs(dir) {
		return nil, errors.New("DBX_PLUGIN_DATA_DIR is required")
	}
	if e := os.MkdirAll(dir, 0700); e != nil {
		return nil, e
	}
	k := filepath.Join(dir, "hub.key")
	key, e := os.ReadFile(k)
	if os.IsNotExist(e) {
		if _, statErr := os.Stat(filepath.Join(dir, "hub.secrets")); !os.IsNotExist(statErr) {
			return nil, errors.New("vault key is missing")
		}
		key = make([]byte, 32)
		if _, e = rand.Read(key); e != nil {
			return nil, e
		}
		f, err := os.OpenFile(k, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return nil, err
		}
		_, e = f.Write(key)
		if err = f.Close(); e == nil {
			e = err
		}
	}
	if e != nil || len(key) != 32 {
		return nil, errors.New("cannot access encryption key")
	}
	block, _ := aes.NewCipher(key)
	aead, e := cipher.NewGCM(block)
	return &vault{dir, aead}, e
}
func (v *vault) read() (State, error) {
	var s State
	b, e := os.ReadFile(filepath.Join(v.dir, "hub.secrets"))
	if os.IsNotExist(e) {
		return s, nil
	}
	l := v.box.NonceSize()
	if e != nil || len(b) < l {
		return s, errors.New("cannot read vault")
	}
	raw, e := v.box.Open(nil, b[:l], b[l:], []byte(pluginID))
	if e != nil || json.Unmarshal(raw, &s) != nil {
		return State{}, errors.New("vault authentication failed")
	}
	return s, s.check()
}
func (v *vault) write(s State) error {
	raw, e := json.Marshal(s)
	if e != nil {
		return e
	}
	nonce := make([]byte, v.box.NonceSize())
	if _, e = rand.Read(nonce); e != nil {
		return e
	}
	sealed := v.box.Seal(nonce, nonce, raw, []byte(pluginID))
	f, e := os.CreateTemp(v.dir, ".pending-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if _, e = f.Write(sealed); e == nil {
		e = f.Sync()
	}
	if ce := f.Close(); e == nil {
		e = ce
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), filepath.Join(v.dir, "hub.secrets"))
}
