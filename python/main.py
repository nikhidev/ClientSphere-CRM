import csv
import hmac
import io
import os
from collections import Counter, defaultdict
from datetime import date
from typing import Annotated, Literal
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="ClientSphere Sales Intelligence")

def authorized(x_service_key: Annotated[str, Header()] = ""):
    secret = os.environ.get("SERVICE_KEY", "")
    if not secret or not hmac.compare_digest(secret.encode(), x_service_key.encode()):
        raise HTTPException(401, "Service authentication required")

class Lead(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    company: str = Field(min_length=1, max_length=160)
    source: str = Field(min_length=1, max_length=160)

class CsvBatch(BaseModel):
    csv_text: str = Field(min_length=1, max_length=100000)

class Deal(BaseModel):
    stage: Literal["new", "qualified", "proposal", "won", "lost"]
    amount_cents: int = Field(ge=0, le=100_000_000_000)
    close_date: date
    cycle_days: float | None = Field(default=None, ge=0)

class Forecast(BaseModel):
    records: list[Deal] = Field(max_length=10000)

def score(lead):
    weights = {"referral": 35, "event": 15, "website": 10}
    return 30 + weights.get(lead.source.lower(), 5) + (0 if lead.email.lower().endswith(("@gmail.com", "@outlook.com")) else 15)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/score", dependencies=[Depends(authorized)])
def score_lead(lead: Lead):
    return {"score": score(lead)}

@app.post("/import", dependencies=[Depends(authorized)])
def parse_import(batch: CsvBatch):
    parser = csv.DictReader(io.StringIO(batch.csv_text), strict=True)
    records, errors, seen = [], [], set()
    try:
        if parser.fieldnames != ["name", "email", "company", "source"]:
            raise HTTPException(422, "Expected name,email,company,source")
        for index, row in enumerate(parser, 2):
            if index > 501:
                raise HTTPException(422, "At most 500 rows")
            try:
                if None in row or any(value is None for value in row.values()):
                    raise ValueError("Invalid columns")
                clean = {key: " ".join(value.strip().split()) for key, value in row.items()}
                clean["email"] = clean["email"].lower()
                lead = Lead.model_validate(clean)
            except ValueError:
                errors.append({"row": index, "reason": "Invalid lead fields"})
                continue
            if lead.email in seen:
                errors.append({"row": index, "reason": "Duplicate email within file"})
                continue
            seen.add(lead.email)
            records.append(lead.model_dump() | {"score": score(lead)})
    except csv.Error as error:
        raise HTTPException(422, "Malformed CSV") from error
    return {"rows": records, "errors": errors}

@app.post("/forecast", dependencies=[Depends(authorized)])
def forecast(batch: Forecast):
    probabilities = {"new": 10, "qualified": 35, "proposal": 70}
    counts = Counter(deal.stage for deal in batch.records)
    closed = counts["won"] + counts["lost"]
    conversion = counts["won"] / closed if closed else 0
    months = defaultdict(int)
    won_times = []
    won_value = 0
    for deal in batch.records:
        if deal.stage == "won":
            won_value += deal.amount_cents
            if deal.cycle_days is not None:
                won_times.append(deal.cycle_days)
        elif deal.stage in probabilities:
            months[deal.close_date.strftime("%Y-%m")] += (deal.amount_cents * probabilities[deal.stage] + 50) // 100
    cycle = sum(won_times) / len(won_times) if won_times else 0
    average = won_value / counts["won"] if counts["won"] else 0
    velocity = round(sum(counts[s] for s in probabilities) * conversion * average / cycle) if cycle >= 1 else None
    return {"weighted_cents": sum(months.values()), "won_cents": won_value, "conversion": conversion,
            "average_cycle_days": cycle, "velocity_cents_per_day": velocity, "stage_counts": counts,
            "forecast_months": dict(sorted(months.items())), "probabilities": probabilities}
