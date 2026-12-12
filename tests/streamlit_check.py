"""Exercise the Streamlit entrypoint and the real Ledgerline API."""

import os
from pathlib import Path
import unittest
from uuid import uuid4

from streamlit.testing.v1 import AppTest


ENTRY = Path(__file__).resolve().parents[1] / "streamlit_app.py"


def widget(elements, label):
    return next(element for element in elements if element.label == label)


class StreamlitCheck(unittest.TestCase):
    def assert_clean(self, app):
        self.assertFalse(app.exception, list(app.exception))
        self.assertFalse(app.error, [element.value for element in app.error])

    def test_read_only_sample_and_search(self):
        app = AppTest.from_file(ENTRY, default_timeout=90)
        app.run()
        self.assert_clean(app)
        self.assertEqual(len(app.dataframe[0].value), 10)
        self.assertIn("Read-only sample workspace", [element.value for element in app.info])
        self.assertNotIn("Add record", [button.label for button in app.button])

        widget(app.text_input, "Search records").set_value("design system").run()
        self.assert_clean(app)
        self.assertEqual(list(app.dataframe[0].value["Project name"]), ["Design system v2"])

        widget(app.sidebar.radio, "Workspace").set_value("Formulas").run()
        self.assert_clean(app)
        self.assertIn("Projects / Budget → Projects / Service fee", [element.value for element in app.text])

    def test_postgres_sign_in_add_record_and_sign_out(self):
        url = os.environ.get("LEDGER_STREAMLIT_TEST_DATABASE_URL")
        if not url:
            self.skipTest("Set LEDGER_STREAMLIT_TEST_DATABASE_URL to a fresh dedicated PostgreSQL database.")
        email = "streamlit-qa@example.com"
        password = "test-password-only-2026"
        name = "Streamlit QA " + uuid4().hex[:8]
        app = AppTest.from_file(ENTRY, default_timeout=90)
        app.secrets.update(LEDGER_DATABASE_URL=url, LEDGER_OWNER_EMAIL=email, LEDGER_OWNER_PASSWORD=password)
        app.run()
        self.assert_clean(app)
        self.assertFalse(app.dataframe)
        widget(app.text_input, "Email").set_value(email)
        widget(app.text_input, "Password").set_value("incorrect")
        widget(app.button, "Sign in").click().run()
        self.assertIn("Check your email and password.", [element.value for element in app.error])
        widget(app.text_input, "Email").set_value(email)
        widget(app.text_input, "Password").set_value(password)
        widget(app.button, "Sign in").click().run()
        self.assert_clean(app)

        widget(app.text_input, "Name").set_value(name)
        widget(app.button, "Add record").click().run()
        self.assert_clean(app)
        self.assertIn(name, list(app.dataframe[0].value["Name"]))

        widget(app.sidebar.radio, "Workspace").set_value("Activity").run()
        self.assert_clean(app)
        self.assertIn("Added a record to Projects", list(app.dataframe[0].value["action"]))
        widget(app.sidebar.button, "Sign out").click().run()
        self.assert_clean(app)
        self.assertFalse(app.dataframe)
        self.assertEqual(widget(app.button, "Sign in").label, "Sign in")


if __name__ == "__main__":
    unittest.main(verbosity=2)
