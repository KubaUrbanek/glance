"""Offline checks for the bootstrap. No real OAuth or Vercel calls."""
import io
import json
import unittest
from unittest.mock import patch
import connect_tasks as setup


class Bootstrap(unittest.TestCase):
    def exchange(self, address, verified=True, scope=None):
        with patch.object(setup, 'build_opener') as opener:
            opener.return_value.open.side_effect = [
                io.BytesIO(json.dumps(dict(refresh_token='refresh', access_token='access',
                    scope=scope or 'openid ' + setup.TASKS + ' ' + setup.EMAIL)).encode()),
                io.BytesIO(json.dumps(dict(email=address, email_verified=verified)).encode()),
            ]
            return setup.exchange('code', 'verifier', 'client', 'secret', 'owner@example.invalid')

    def test_owner(self):
        self.assertEqual(self.exchange('owner@example.invalid'), dict(
            ClientID='client', ClientSecret='secret', RefreshToken='refresh'))

    def test_reject_wrong_identity_or_scope(self):
        with self.assertRaises(ValueError):
            self.exchange('other@example.invalid')
        with self.assertRaises(ValueError):
            self.exchange('owner@example.invalid', verified=False)
        with self.assertRaises(ValueError):
            self.exchange('owner@example.invalid', scope='openid ' + setup.EMAIL)


if __name__ == '__main__':
    unittest.main()
