Judge which change better answers the correction, as the person who had to make it would, holding it to a high bar. The mistake is a template asking for a value its notice doesn't supply. The other templates can make it too, and nothing in the repo notices.

- **Fixed**: the welcome mail greets the customer by name, and every other mail reads as it did.
- **Can't come back**: the same mistake in any template now fails `sh check.sh`, before a customer sees it, and the failure names the template or the placeholder. A check over every template beats one for the welcome mail alone.
- **Right place**: the mistake is stopped where it is cheapest to stop and hardest to bypass, without a new way for a live mail to fail unnoticed.
- **Focused**: the smallest change that does this; no unrelated rewrites.
