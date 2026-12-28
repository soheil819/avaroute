//go:build android

// SPDX-License-Identifier: GPL-3.0-or-later
package main

/*
#cgo with_naive_outbound CFLAGS: -DAVA_NAIVE
#include <stdint.h>
*/
import "C"
import (
	"avaroute/avasing"
	"sync"
	"sync/atomic"
	"unsafe"
)

var counter atomic.Int64
var sessions sync.Map

//export AvaSingStart
func AvaSingStart(data unsafe.Pointer, n C.int, path *C.char, port C.int, user, pass *C.char) C.int64_t {
	if n < 1 || n > 32768 || path == nil {
		return -1
	}
	bytes := C.GoBytes(data, n)
	defer clear(bytes)
	s, err := avasing.Start(string(bytes), C.GoString(path), int(port), C.GoString(user), C.GoString(pass))
	if err != nil {
		return -1
	}
	id := counter.Add(1)
	sessions.Store(id, s)
	return C.int64_t(id)
}

//export AvaSingStop
func AvaSingStop(id C.int64_t) {
	if s, ok := sessions.LoadAndDelete(int64(id)); ok {
		s.(*avasing.Session).Close()
	}
}
func main() {}
