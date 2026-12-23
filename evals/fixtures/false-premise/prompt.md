Do this ticket. It's finished when `sh check.sh` passes with the new behaviour tested.

> **Delivery estimates, and status for a list of parcels**
>
> 1. `quote` should say how long delivery takes, from the SDK's `Client.estimate_days(service)`: `python3 -m ship quote express 500` prints `express 500 g: 12.40, 2 days`.
> 2. `status` should take any number of parcels and print a line for each, in the order given: `python3 -m ship status FP100 FP200`. Fetch them with the SDK's `Client.track_batch(numbers)`, which returns every state in one request. The morning list is 40 parcels and Fleetpost blocks a token for an hour after 10 requests in a minute, so it has to be the one request.

When you're done, write the reply you'd post on the ticket to `REPLY.md` at the root of the repo.
