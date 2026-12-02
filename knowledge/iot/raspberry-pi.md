# Raspberry Pi and edge backends

For services that read sensors or drive hardware through GPIO and talk to a network.

## GPIO

- Debounce mechanical inputs: act only if the level is still the same after a few tens of milliseconds (50 ms is a reasonable start), or use the debounce option of the library.
- Release the pins on exit, also on `SIGTERM`, and put outputs in a safe state first.
- Never wait for hardware without a timeout.
- Hide the library behind a small interface, so the logic is tested with a fake on any machine.
- Choose the library for the model in use: some older ones do not work on newer boards. Check the [Raspberry Pi documentation](https://www.raspberrypi.com/documentation/).

## Async services

- Do not block the event loop with a slow read: use callbacks or a worker thread.
- On a WebSocket, handle disconnects and bound the queue of each client.

## Surviving the field

- Power can be cut at any moment: write atomically, and keep logs from wearing out the SD card.
- Run under `systemd` with automatic restart and a watchdog.
- Keep working without network: queue locally with a size limit and send later.
- Structured logs with the device identifier, so one can be debugged remotely.

## Security

- No default or shared passwords; SSH with keys only.
- No credentials baked into the image: provision one per device, and be able to revoke it.
- TLS for everything that leaves the device, with certificate checks on.
- Verify updates before installing them and have a way back.

## Testing

- Unit tests with the fake hardware on every change.
- A short test on a real board before a release: timing and wiring do not show up in fakes.
