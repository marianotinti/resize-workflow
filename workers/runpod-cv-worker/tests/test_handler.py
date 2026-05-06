import unittest

from fastapi.testclient import TestClient

from handler import create_app


class HttpHandlerTests(unittest.TestCase):
    def test_http_run_endpoint_uses_worker_contract(self):
        client = TestClient(create_app())

        response = client.post(
            "/run",
            json={
                "input": {
                    "operation": "analyze_image",
                    "image_url": "https://example.com/source.png",
                    "job_id": "job-http",
                }
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["operation"], "analyze_image")
        self.assertEqual(response.json()["job_id"], "job-http")

    def test_http_health_endpoint_reports_ready(self):
        client = TestClient(create_app())

        response = client.get("/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ready", "service": "runpod-cv-worker"})


if __name__ == "__main__":
    unittest.main()
