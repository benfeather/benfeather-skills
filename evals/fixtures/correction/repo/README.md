# mailer

Writes the shop's mails. The shop calls it with an event, and sends what it prints.

```sh
python3 -m mailer password-reset '{"email": "ada@example.com", "name": "Ada", "link": "https://shop.example/r/1"}'
```

- `mailer/notices.py`: one function per mail, giving its template the values it needs.
- `mailer/templates/`: the mails' text. The first line is the subject, and `{{name}}` stands for a value.
- `mailer/render.py`: fills a template in.
- `sh check.sh`: the gate. It runs every test, and the deploy runs it first.
