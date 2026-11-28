import pytest
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

@pytest.fixture
def auth(monkeypatch):
    monkeypatch.setenv("SERVICE_KEY", "test-key")
    return {"X-Service-Key": "test-key"}

def test_score(auth):
    lead = {"name":"Person","email":"person@example.test","company":"Example","source":"referral"}
    assert client.post("/score", json=lead).status_code == 401
    assert client.post("/score", headers=auth, json=lead).json()["score"] == 80

def test_import(auth):
    csv_text = "name,email,company,source\nPerson,PERSON@example.test,Example,event\nOther,person@example.test,Example,event\nBroken,invalid,Example,web"
    result = client.post("/import", headers=auth, json={"csv_text": csv_text}).json()
    assert result["rows"][0]["email"] == "person@example.test"
    assert len(result["errors"]) == 2

def test_forecast(auth):
    records = [{"stage":stage,"amount_cents":10000,"close_date":"2026-12-20","cycle_days":5}
               for stage in ["new","proposal","won","lost"]]
    report = client.post("/forecast", headers=auth, json={"records":records}).json()
    assert report["weighted_cents"] == 8000
    assert report["conversion"] == .5
    assert report["velocity_cents_per_day"] == 2000
