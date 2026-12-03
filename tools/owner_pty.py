"""Run scripted console prompts on a real POSIX pseudoterminal with echo verification."""
import errno
import fcntl
import os
import pty
import select
import subprocess
import termios
import time

def interact(command, directory, env, replies, secret, expected, required_output=()):
    master,slave=pty.openpty()
    def take_terminal():
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    proc=subprocess.Popen(command,cwd=directory,env=env,stdin=slave,stdout=slave,stderr=slave,preexec_fn=take_terminal)
    tail=b''
    transcript=bytearray()
    def read():
        if not select.select([master],[],[],15)[0]:
            raise TimeoutError('Timed out at synthetic terminal')
        try:chunk=os.read(master,8192)
        except OSError as exc:
            if exc.errno!=errno.EIO:raise
            return b''
        transcript.extend(chunk)
        return chunk
    try:
        for prompt,answer in replies:
            marker=prompt.encode()
            while marker not in tail:
                data=read()
                if not data:raise AssertionError('Terminal exited before prompt')
                tail+=data
            tail=tail.split(marker,1)[1]
            if prompt in ['New owner password','Confirm password']:
                end=time.monotonic()+4
                while termios.tcgetattr(slave)[3] & termios.ECHO:
                    if time.monotonic()>end:raise AssertionError('TTY echo stayed enabled')
                    time.sleep(.02)
            os.write(master,answer.encode()+b'\n')
        os.close(slave);slave=None
        while read():pass
        if proc.wait(timeout=10)!=expected or secret.encode() in transcript:
            raise AssertionError('Unexpected TTY exit or exposed synthetic password; transcript withheld')
        for message in required_output:
            if message.encode() not in transcript:
                raise AssertionError('Expected onboarding instructions were absent; transcript withheld')
    finally:
        if slave is not None:os.close(slave)
        os.close(master)
        if proc.poll() is None:proc.kill();proc.wait()
