import unittest

from mailer.notices import password_reset


class PasswordReset(unittest.TestCase):
    def test_sends_the_link_to_the_customer(self):
        mail = password_reset({"email": "ada@example.com", "name": "Ada", "link": "https://x/1"})
        self.assertEqual(mail.to, "ada@example.com")
        self.assertIn("https://x/1", mail.body)
