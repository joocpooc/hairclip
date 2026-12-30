"""Send an .hcl file to the clip over USB serial (bench testing without Bluetooth).

Usage:  py firmware/tools/serial_put.py COM5 sample.hcl [item_id_hex]
Needs pyserial (PlatformIO already installs it; otherwise `py -m pip install pyserial`).
"""
import sys
import time
import zlib

import serial  # type: ignore


def main() -> None:
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    port, path = sys.argv[1], sys.argv[2]
    data = open(path, "rb").read()
    item_id = sys.argv[3] if len(sys.argv) > 3 else f"{(zlib.crc32(path.encode()) or 1):08x}"
    crc = zlib.crc32(data) & 0xFFFFFFFF
    with serial.Serial(port, 115200, timeout=10) as s:
        time.sleep(0.3)
        s.reset_input_buffer()
        s.write(f"put {item_id} {len(data)} {crc:08x}\n".encode())
        line = s.readline().decode(errors="replace").strip()
        if line != "READY":
            sys.exit(f"clip said: {line!r}")
        block = 4096  # must match PUT_BLOCK in serial_cmd.cpp
        for i in range(0, len(data), block):
            s.write(data[i : i + block])
            if i + block < len(data) and s.read(1) != b"+":
                sys.exit(f"clip stopped answering after {i + block} bytes")
            print(f"\r{min(i + block, len(data)) * 100 // len(data)}%", end="", flush=True)
        print()
        s.timeout = 20
        print("clip:", s.readline().decode(errors="replace").strip())


if __name__ == "__main__":
    main()
