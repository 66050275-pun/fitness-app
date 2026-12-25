"""NutriAI's Billing API: credits, held before an AI call and charged or given back after it.

A service of its own (docs/PAYMENT_AND_CREDIT_PLAN.md, Section 1.1). It shares no code with backend/ in either
direction, and never receives a photo, a dish name, a PIN or anything from the diary.
"""

__version__ = "0.1.0"
