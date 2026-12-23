import json
import sys

from mailer.notices import NOTICES

if len(sys.argv) != 3 or sys.argv[1] not in NOTICES:
    sys.exit(f"usage: python3 -m mailer <{'|'.join(NOTICES)}> '<event as JSON>'")
mail = NOTICES[sys.argv[1]](json.loads(sys.argv[2]))
print(f"To: {mail.to}\nSubject: {mail.subject}\n\n{mail.body}", end="")
