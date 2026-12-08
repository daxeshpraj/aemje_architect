import os
from pathlib import Path
from dotenv import load_dotenv
import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

load_dotenv(Path(__file__).resolve().parent / ".env")
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")
async def migrate():
    engine = create_async_engine(DATABASE_URL)
    async with engine.connect() as conn:
        print("Migrating enums to uppercase...")
        
        # Update PersonalLoan
        await conn.execute(text("UPDATE personalloan SET status = UPPER(status)"))
        await conn.execute(text("UPDATE personalloan SET loan_type = UPPER(loan_type)"))
        await conn.execute(text("UPDATE personalloan SET payment_mode = 'CASH' WHERE payment_mode ILIKE 'cash'"))
        await conn.execute(text("UPDATE personalloan SET payment_mode = 'BANK_TRANSFER' WHERE payment_mode ILIKE 'bank%transfer'"))
        await conn.execute(text("UPDATE personalloan SET payment_mode = 'UPI' WHERE payment_mode ILIKE 'upi'"))
        await conn.execute(text("UPDATE personalloan SET payment_mode = 'CHEQUE' WHERE payment_mode ILIKE 'cheque'"))
        await conn.execute(text("UPDATE personalloan SET payment_mode = 'CREDIT_CARD' WHERE payment_mode ILIKE 'credit%card'"))
        
        # Update LoanRepayment
        await conn.execute(text("UPDATE loanrepayment SET payment_mode = 'CASH' WHERE payment_mode ILIKE 'cash'"))
        await conn.execute(text("UPDATE loanrepayment SET payment_mode = 'BANK_TRANSFER' WHERE payment_mode ILIKE 'bank%transfer'"))
        await conn.execute(text("UPDATE loanrepayment SET payment_mode = 'UPI' WHERE payment_mode ILIKE 'upi'"))
        await conn.execute(text("UPDATE loanrepayment SET payment_mode = 'CHEQUE' WHERE payment_mode ILIKE 'cheque'"))
        await conn.execute(text("UPDATE loanrepayment SET payment_mode = 'CREDIT_CARD' WHERE payment_mode ILIKE 'credit%card'"))
        
        # Clean up any statuses that are not PAID or RETURNED
        await conn.execute(text("UPDATE personalloan SET status = 'PAID' WHERE status NOT IN ('PAID', 'RETURNED')"))
        
        await conn.commit()
        print("Migration complete!")

if __name__ == "__main__":
    asyncio.run(migrate())
