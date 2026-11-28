from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

root = Path(__file__).resolve().parents[1]
output = root / "output/pdf/ClientSphere-CRM-Submission.pdf"
output.parent.mkdir(parents=True, exist_ok=True)
ink = colors.HexColor("#211B37")
accent = colors.HexColor("#6444CB")
light = colors.HexColor("#EDE8F9")
muted = colors.HexColor("#514A62")
body = ParagraphStyle("Body", fontName="Helvetica", fontSize=10, leading=14, spaceAfter=8, textColor=ink)
small = ParagraphStyle("Small", parent=body, fontSize=8.6, leading=11.2, spaceAfter=0)
heading = ParagraphStyle("Heading", parent=body, fontName="Helvetica-Bold", fontSize=17, leading=21, spaceBefore=11, spaceAfter=8)
title = ParagraphStyle("Title", parent=heading, fontSize=35, leading=39, spaceBefore=0, spaceAfter=11)
hero = ParagraphStyle("Hero", parent=body, fontSize=12, leading=17, textColor=muted, spaceAfter=16)
story = []

def add(text, style=body):
    story.append(Paragraph(text, style))

def table(data, widths):
    rows = [[Paragraph(("<b>" + escape(col) + "</b>") if index == 0 else escape(col), small)
             for col in row] for index, row in enumerate(data)]
    result = Table(rows, colWidths=widths, hAlign="LEFT", repeatRows=1)
    result.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, 0), light),
        ("LINEBELOW", (0, 0), (-1, -1), 0.5, light),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.extend([result, Spacer(1, 10)])

add("ClientSphere CRM", title)
add("Customer relationships, opportunity management and sales forecasting", hero)
add("Project overview", heading)
add("ClientSphere gives sales and support teams a shared workspace for leads, contacts, companies, opportunities, calls, emails, meetings and tasks. Managers use the pipeline to assess open value, win rate and expected close months. Administrators configure follow-up rules and review activity history.")
add("Local demonstration", heading)
add("Open <b>http://127.0.0.1:43980/</b> and sign in to the Northstar Studio workspace. The preconfigured Windows demo uses the synthetic password <b>ClientSphereDemo2026!</b>.")
table([
    ["Role", "Email", "Review workflow"],
    ["Sales representative", "sales@clientsphere.test", "Open an opportunity and move it to Qualified to trigger a task."],
    ["Sales manager", "manager@clientsphere.test", "Review weighted monthly forecasts and win rate."],
    ["Marketing", "marketing@clientsphere.test", "Validate and import leads from a CSV."],
    ["Support", "support@clientsphere.test", "Log activity on an explicitly shared opportunity."],
    ["Administrator", "admin@clientsphere.test", "Inspect automation jobs and audit events."],
], [114, 144, 230])
add("Architecture", heading)
table([
    ["Service", "Responsibility"],
    ["Next.js and TanStack Query", "React and TypeScript interface with same-origin API requests."],
    ["Express and PostgreSQL", "Business rules, tenant authorization, relational data, workflows and audit history."],
    ["FastAPI and Pydantic", "Validates imports, computes lead scores and calculates sales intelligence."],
    ["Durable job worker", "Delivers delayed follow-ups with retry tracking. Compose adds BullMQ and Redis."],
], [153, 335])
add("Run the project from D:\\ClientSphere using scripts\\setup-local.ps1 and scripts\\start-local.ps1. The README includes prerequisites, environment setup, migration, seed, test and Docker commands.", small)

story.append(PageBreak())
add("Verification and evidence", heading)
table([
    ["Check", "Observed result"],
    ["TypeScript and production build", "Passed. Next.js generated the production application."],
    ["PostgreSQL API scenario", "Passed. Cross-tenant isolation, team sharing, idempotent CSV import and lead conversion, job replay, signed events, and forecast accuracy."],
    ["Python and browser suites", "Three pytest tests and two Playwright tests passed. Browser cases covered the pipeline, import preview, and manager forecast on mobile."],
    ["Database backup and restore", "Restored into a fresh temporary database and verified the demo organization and five opportunities."],
    ["Node production dependency audit", "No known vulnerabilities reported by npm audit during this run."],
], [153, 335])
add("Sales pipeline", heading)
screenshot = root / "output/evidence/pipeline.png"
if screenshot.exists():
    preview = Image(str(screenshot), width=488, height=274.5)
    preview.hAlign = "LEFT"
    story.append(preview)
    story.append(Spacer(1, 8))
    add("Captured from the local sales representative session with five synthetic opportunities.", small)
add("Incident drill", heading)
add("Concurrent import and conversion tests produced one record per business operation. The retry drill verified that only an administrator could reset a failed job and that duplicate delivery produced one follow-up task.")

story.append(PageBreak())
add("Assessment coverage", heading)
rows = [["#", "Assessment", "Evidence or remaining verification"]]
readme = (root / "README.md").read_text(encoding="utf-8")
for line in readme.splitlines():
    if line.startswith("| ") and line[2:4].isdigit():
        rows.append([field.strip() for field in line.strip("|").split("|")])
table(rows, [28, 124, 336])
add("The local review copy includes the README, API and Postman references, architecture and ER diagrams, incident notes, and Docker and GitHub Actions configuration. GitHub and hosted verification are pending.", small)

def frame(canvas, document):
    canvas.setFillColor(accent)
    canvas.rect(50, 788, 43, 2, fill=1, stroke=0)
    canvas.setFillColor(muted)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(50, 801, "CLIENTSPHERE  /  PROJECT SUBMISSION")
    canvas.drawString(50, 34, "LOCAL REVIEW EDITION")
    canvas.drawRightString(545, 34, str(document.page))

document = SimpleDocTemplate(str(output), pagesize=A4, leftMargin=50, rightMargin=50,
                             topMargin=60, bottomMargin=53, title="ClientSphere CRM Project Submission")
document.build(story, onFirstPage=frame, onLaterPages=frame)
