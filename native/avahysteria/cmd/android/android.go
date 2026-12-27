//go:build android

// SPDX-License-Identifier: MIT
package main

/*
#include <stdint.h>
*/
import "C"
import (
	"avaroute/avahysteria"
	"sync"
	"sync/atomic"
	"unsafe"
)

var counter atomic.Int64
var sessions sync.Map

//export AvaHysteriaStart
func AvaHysteriaStart(data unsafe.Pointer, n C.int, path *C.char, port C.int, user, pass *C.char) C.int64_t {
	if n < 1 || n > 32768 || path == nil {
		return -1
	}
	bytes := C.GoBytes(data, n)
	defer clear(bytes)
	s, err := avahysteria.Start(string(bytes), C.GoString(path), int(port), C.GoString(user), C.GoString(pass))
	if err != nil {
		return -1
	}
	id := counter.Add(1)
	sessions.Store(id, s)
	return C.int64_t(id)
}

//export AvaHysteriaStop
func AvaHysteriaStop(id C.int64_t) {
	if s, ok := sessions.LoadAndDelete(int64(id)); ok {
		s.(*avahysteria.Session).Close()
	}
}
func main() {}
