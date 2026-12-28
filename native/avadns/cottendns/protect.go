// SPDX-License-Identifier: GPL-3.0-or-later
package cottendns

import (
	"errors"
	"golang.org/x/sys/unix"
	"time"
)

func protectFD(path string, fd int) error {
	sock, err := unix.Socket(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	if err != nil {
		return err
	}
	defer unix.Close(sock)
	unix.CloseOnExec(sock)
	timeout := unix.NsecToTimeval((3 * time.Second).Nanoseconds())
	if err = unix.SetsockoptTimeval(sock, unix.SOL_SOCKET, unix.SO_RCVTIMEO, &timeout); err != nil {
		return err
	}
	if err = unix.SetsockoptTimeval(sock, unix.SOL_SOCKET, unix.SO_SNDTIMEO, &timeout); err != nil {
		return err
	}
	if err = unix.Connect(sock, &unix.SockaddrUnix{Name: path}); err != nil {
		return err
	}
	if err = unix.Sendmsg(sock, []byte{1}, unix.UnixRights(fd), nil, 0); err != nil {
		return err
	}
	b := []byte{0}
	n, err := unix.Read(sock, b)
	if err != nil || n != 1 || b[0] != 1 {
		return errors.New("socket protection denied")
	}
	return nil
}
