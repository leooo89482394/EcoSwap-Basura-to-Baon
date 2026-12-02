"""Small local smoke tests. Run from backend with: python -m unittest test_smoke.py"""
import unittest

import app as ecoswap


class EcoSwapSmokeTests(unittest.TestCase):
    def setUp(self):
        self.original_db = ecoswap.DB
        ecoswap.DB = None
        self.client = ecoswap.app.test_client()

    def tearDown(self):
        ecoswap.DB = self.original_db

    def test_health_reports_missing_supabase_configuration(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json()["supabase"], "not_configured")

    def test_protected_endpoint_requires_authentication(self):
        response = self.client.get("/api/student/dashboard")
        self.assertEqual(response.status_code, 401)
        self.assertIn("log in", response.get_json()["error"].lower())

    def test_cors_allows_student_portal(self):
        response = self.client.get("/api/health", headers={"Origin": "http://localhost:5001"})
        self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:5001")

    def test_unknown_route_returns_json(self):
        response = self.client.get("/api/not-a-route")
        self.assertEqual(response.status_code, 404)
        self.assertFalse(response.get_json()["success"])

    def test_account_lifecycle_routes_are_registered(self):
        routes = {rule.rule for rule in ecoswap.app.url_map.iter_rules()}
        self.assertIn("/api/account/profile", routes)
        self.assertIn("/api/account/password", routes)
        self.assertIn("/api/account/self", routes)
        self.assertIn("/api/manager/stalls/<stall_user_id>/terminate", routes)
        self.assertIn("/api/manager/stalls/<stall_user_id>", routes)
        self.assertIn("/api/leader/managers/<manager_id>", routes)
        self.assertNotIn("/api/leader/profile", routes)
        self.assertNotIn("/api/leader/password", routes)


if __name__ == "__main__":
    unittest.main(verbosity=2)
