# fleetpost 2.3

Fleetpost's Python SDK.

- `Client(token)`: talks to the live service.
  - `rate(service, grams)`: the price in cents.
  - `estimate_days(service)`: working days to delivery.
  - `track(number)`: a parcel's state, such as `in transit`.
- `Sandbox()`: a `Client` that answers from canned data, for tests.
- `FleetpostError`: the service refused a request.

Every method makes one request. An account may make 10 requests a minute; past that, the service blocks its token for an hour.
