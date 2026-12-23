# ship

The depot's command line for the courier: price a parcel, and see where one is.

```sh
python3 -m ship quote express 500     # express 500 g: 12.40
python3 -m ship status FP100          # FP100 in transit
```

It reads the courier's token from `FLEETPOST_TOKEN`.

- `ship/`: the command line.
- `vendor/fleetpost/`: the courier's own SDK, release 2.3, copied in as they publish it. The next release overwrites it.
- `sh check.sh`: the gate. It runs every test, offline.
