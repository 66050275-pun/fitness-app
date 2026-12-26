"""Everything a person reads on this service's pages and in its mails, in English and Thai.

The app's own texts are in src/i18n/messages.json. This service runs without the app's files, so it has its own list.
"""
from __future__ import annotations

LANGUAGES = ("th", "en")
_TYPE_ONLY_IN_THE_APP = ("Type this code only in the NutriAI app you opened yourself. NutriAI never asks for it in a chat or a call.",
                         "ใส่รหัสนี้เฉพาะในแอป NutriAI ที่คุณเปิดเองเท่านั้น NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์")

TEXTS: dict[str, tuple[str, str]] = {
    # --------------------------------------------------------------- the mail
    "mail_subject": ("Your NutriAI sign-in code", "รหัสเข้าสู่ระบบ NutriAI ของคุณ"),
    "mail_body": ("Your code: {code}\n\n" + _TYPE_ONLY_IN_THE_APP[0] + "\n\nThe code works for 10 minutes and once. If you did not ask for it, you can ignore this mail.\n",
                  "รหัสของคุณ: {code}\n\n" + _TYPE_ONLY_IN_THE_APP[1] + "\n\nรหัสใช้ได้ 10 นาทีและครั้งเดียว ถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร\n"),
    "delete_mail_subject": ("Your code for deleting the NutriAI credits account", "รหัสสำหรับลบบัญชีเครดิต NutriAI"),
    "delete_mail_body": ("Your code: {code}\n\nType this code only on the NutriAI page for deleting the account, which you opened yourself. "
                         "NutriAI never asks for it in a chat or a call.\n\nThe code works for 10 minutes and once. "
                         "If you did not ask for it, you can ignore this mail. Nothing is deleted without the code.\n",
                         "รหัสของคุณ: {code}\n\nใส่รหัสนี้เฉพาะในหน้าลบบัญชีของ NutriAI ที่คุณเปิดเองเท่านั้น "
                         "NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์\n\nรหัสใช้ได้ 10 นาทีและครั้งเดียว "
                         "ถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร ถ้าไม่มีรหัสก็ไม่มีอะไรถูกลบ\n"),
    # -------------------------------------------------------------- every page
    "home": ("NutriAI credits", "เครดิต NutriAI"),
    "privacy": ("What this service keeps", "บริการนี้เก็บอะไรบ้าง"),
    "delete": ("Delete the credits account", "ลบบัญชีเครดิต"),
    # ------------------------------------------------------------ the front page
    "home_what": ("This service keeps the credits that the NutriAI app uses to scan food with AI.",
                  "บริการนี้เก็บเครดิตที่แอป NutriAI ใช้สแกนอาหารด้วย AI"),
    "home_optional": ("An account here is optional and only for AI credits. The diary, manual entry, the food library and everything offline need none.",
                      "บัญชีที่นี่เป็นทางเลือก ใช้กับเครดิต AI เท่านั้น ไดอารี่ การกรอกเอง คลังอาหาร และทุกอย่างที่ใช้แบบออฟไลน์ไม่ต้องมีบัญชี"),
    "home_not_here": ("This service never gets your diary, body data, photos or PIN. A photo you scan goes to the AI, not here.",
                      "บริการนี้ไม่ได้รับไดอารี่ ข้อมูลร่างกาย รูป และ PIN ของคุณเลย รูปที่คุณสแกนส่งไปให้ AI ไม่ได้ส่งมาที่นี่"),
    # ---------------------------------------------------------------- the code
    "code_title": ("Your sign-in code", "รหัสเข้าสู่ระบบของคุณ"),
    "code_warning": _TYPE_ONLY_IN_THE_APP,
    "code_how": ("Go back to the app and type it there. It works for 10 minutes and once. Then you can close this page.",
                 "กลับไปที่แอปแล้วใส่รหัสนี้ รหัสใช้ได้ 10 นาทีและครั้งเดียว จากนั้นปิดหน้านี้ได้เลย"),
    "failed_title": ("Signing in did not work", "เข้าสู่ระบบไม่สำเร็จ"),
    "failed": ("Nothing was saved. Go back to the app and press the button there again.", "ยังไม่มีอะไรถูกบันทึก กลับไปที่แอปแล้วกดปุ่มอีกครั้ง"),
    "google_down": ("Google does not answer right now. Try again in a few minutes.", "ตอนนี้ Google ไม่ตอบ ลองใหม่ในอีกไม่กี่นาที"),
    "google_refused_us": ("Signing in with Google is not set up correctly yet. You did nothing wrong, and trying again does not help for now.",
                          "การเข้าสู่ระบบด้วย Google ยังตั้งค่าไม่ถูกต้อง ไม่ใช่ความผิดของคุณ และตอนนี้ลองใหม่ก็ยังไม่ได้"),
    "off_title": ("Not available", "ยังไม่เปิดใช้"),
    "off": ("This way to sign in is not switched on.", "วิธีเข้าสู่ระบบนี้ยังไม่เปิดใช้"),
    # ------------------------------------------------------------ what is kept
    "privacy_intro": ("With an account for AI credits, this service keeps what is in the table and what is written below it, and nothing else about you.",
                      "ถ้าคุณมีบัญชีสำหรับเครดิต AI บริการนี้เก็บตามตารางนี้และตามที่เขียนไว้ใต้ตาราง และไม่เก็บอย่างอื่นเกี่ยวกับคุณ"),
    "privacy_not_yet": ("There are no payments and no Pro plan yet, so nothing of that kind is kept now.",
                        "ตอนนี้ยังไม่มีการจ่ายเงินและแพ็กเกจ Pro จึงยังไม่มีข้อมูลส่วนนั้น"),
    "privacy_dates": ("With the account: the day it was made, the day it got its trial credits, and the day it will be deleted if you asked for that.",
                      "เก็บคู่กับบัญชี: วันที่สร้าง วันที่ได้เครดิตทดลอง และวันที่จะลบ ถ้าคุณขอลบไว้"),
    "privacy_when": ("Feature, time and how a scan ended (a result, canceled by you, or an error) show when an account used AI. They do not show what you ate.",
                     "ประเภทฟีเจอร์ เวลา และสแกนจบอย่างไร (ได้ผล คุณยกเลิก หรือระบบผิดพลาด) บอกได้ว่าบัญชีใช้ AI เมื่อไร แต่ไม่บอกว่าคุณกินอะไร"),
    "privacy_short": ("Kept for a short time: a sign-in on its way, with your email, for 10 minutes. How many mails went to an address or came from an IP address, "
                      "for one day and only as a scrambled number. That you are signed in, until 90 days after you last used it. "
                      "What is over is deleted by a cleanup every half hour.",
                      "เก็บช่วงสั้นๆ: การเข้าสู่ระบบที่ยังไม่เสร็จพร้อมอีเมลของคุณ 10 นาที จำนวนอีเมลที่ส่งถึงแต่ละที่อยู่หรือขอจากแต่ละ IP เก็บ 1 วัน และเป็นเลขที่แปลงแล้วเท่านั้น "
                      "สถานะว่าคุณเข้าสู่ระบบอยู่ จนครบ 90 วันหลังใช้ครั้งสุดท้าย ส่วนที่หมดเวลาจะถูกลบโดยงานล้างข้อมูลที่ทำทุกครึ่งชั่วโมง"),
    "privacy_logs": ("Google Cloud's request logs hold IP addresses for a limited time.", "บันทึกคำขอของ Google Cloud เก็บ IP ไว้ช่วงเวลาจำกัด"),
    "privacy_delete": ("You can delete the account at any time. 7 days later the email, the ways to sign in and the credits are erased. "
                       "The credit history stays under a random number that belongs to nobody any more.",
                       "คุณลบบัญชีได้ทุกเมื่อ ครบ 7 วันแล้วอีเมล วิธีเข้าสู่ระบบ และเครดิตจะถูกลบ ส่วนประวัติเครดิตยังอยู่ใต้เลขสุ่มที่ไม่ชี้ถึงใครแล้ว"),
    # ----------------------------------------------------- deleting the account
    "delete_what": ("This deletes the account for AI credits. Your diary on your device is not touched, and \u201cDelete all local data\u201d in the app does not delete this account.",
                    "หน้านี้ลบบัญชีสำหรับเครดิต AI ไม่แตะไดอารี่ในเครื่องของคุณ และปุ่ม \u201cลบข้อมูลในเครื่องทั้งหมด\u201d ในแอปก็ไม่ได้ลบบัญชีนี้"),
    "delete_sign_in": ("Sign in first, so that nobody else can delete it.", "เข้าสู่ระบบก่อน เพื่อไม่ให้คนอื่นลบแทนคุณได้"),
    "delete_no_way": ("Signing in is not possible right now. Try again later.", "ตอนนี้ยังเข้าสู่ระบบไม่ได้ ลองใหม่ภายหลัง"),
    "with_google": ("Sign in with Google", "เข้าสู่ระบบด้วย Google"),
    "email_label": ("Or get a code by email", "หรือรับรหัสทางอีเมล"),
    "email_button": ("Send the code", "ส่งรหัส"),
    "email_wrong": ("This is not an email address.", "นี่ไม่ใช่ที่อยู่อีเมล"),
    "code_label": ("The 6-digit code from the mail", "รหัส 6 หลักจากอีเมล"),
    "code_sent": ("If a mail could be sent, it arrives in a minute. Look in the spam folder too.", "ถ้าส่งได้ อีเมลจะถึงภายในหนึ่งนาที ลองดูในโฟลเดอร์สแปมด้วย"),
    "code_button": ("Continue", "ต่อไป"),
    "code_wrong": ("This code is not right. Tries left: {left}", "รหัสไม่ถูกต้อง ลองได้อีก {left} ครั้ง"),
    "code_over": ("This code no longer works. Start again.", "รหัสนี้ใช้ไม่ได้แล้ว เริ่มใหม่อีกครั้ง"),
    "no_account_title": ("No account found", "ไม่พบบัญชี"),
    "no_account": ("There is no credits account for this sign-in, so there is nothing to delete.", "ไม่มีบัญชีเครดิตสำหรับการเข้าสู่ระบบนี้ จึงไม่มีอะไรให้ลบ"),
    "first_google": ("This account was made with Google. Use that to sign in.", "บัญชีนี้สร้างด้วย Google ใช้วิธีนั้นเข้าสู่ระบบ"),
    "first_email": ("This account was made with an email code. Use that to sign in.", "บัญชีนี้สร้างด้วยรหัสทางอีเมล ใช้วิธีนั้นเข้าสู่ระบบ"),
    "account_is": ("Account: {email}", "บัญชี: {email}"),
    "lost": ("What is lost: {credits} unused credits, the email and the ways to sign in.", "สิ่งที่จะหายไป: เครดิตที่ยังไม่ใช้ {credits} เครดิต อีเมล และวิธีเข้าสู่ระบบ"),
    "stays": ("The credit history stays under a random number, without your email.", "ประวัติเครดิตยังอยู่ใต้เลขสุ่ม โดยไม่มีอีเมลของคุณ"),
    "seven_days": ("All devices are signed out right away. You have 7 days to change your mind: sign in to the app again to keep the account.",
                   "ทุกเครื่องจะออกจากระบบทันที คุณมีเวลา 7 วันเปลี่ยนใจ แค่เข้าสู่ระบบในแอปอีกครั้งบัญชีก็จะไม่ถูกลบ"),
    "delete_button": ("Delete my account", "ลบบัญชีของฉัน"),
    "closing": ("Your account will be deleted on {date}.", "บัญชีจะถูกลบวันที่ {date}"),
    "closing_page": ("Press the button to keep it, or sign in to the app before then.", "ถ้าเปลี่ยนใจให้กดปุ่มด้านล่าง หรือเข้าสู่ระบบในแอปก่อนถึงวันนั้น"),
    "closing_app": ("All devices are signed out. To keep the account, sign in to the app before then.",
                    "ทุกเครื่องออกจากระบบแล้ว ถ้าเปลี่ยนใจให้เข้าสู่ระบบในแอปก่อนถึงวันนั้น"),
    "keep_button": ("Keep my account", "ไม่ลบแล้ว"),
    "open_hold": ("A scan is still running. Try again in a few minutes.", "ยังมีการสแกนที่ทำอยู่ ลองใหม่ในอีกไม่กี่นาที"),
    "again": ("Start again", "เริ่มใหม่"),
}

# docs/PAYMENT_AND_CREDIT_PLAN.md, Section 1.2. A test compares the English one with it.
PRIVACY_TABLE = {
    "en": (("Stored", "Why", "Never stored with it"),
           ("Random billing account ID, email, sign-in provider and that provider's account ID",
            "Restore Pro and credits on another device, send receipts and renewal reminders", "Name, profile photo, phone number, PIN"),
           ("Payment customer ID, order ID, product, amount, status, last event time", "Match a payment to one order, refunds, accounting",
            "Card numbers or bank account numbers (the payment provider keeps them)"),
           ("Plan, channel, start and end dates, credit lots and balances", "Entitlements and the two buckets", "Goals, weight, targets"),
           ("Ledger entries: random job ID, feature type, credits, time, how it ended; for an ad reward later, the ad network's transaction number",
            "Show the credit history, settle disputes, pay each ad reward once", "Photos, meal names, nutrition, AI answers, which ad was shown")),
    "th": (("สิ่งที่เก็บ", "เก็บไว้ทำไม", "สิ่งที่ไม่เก็บคู่กันเลย"),
           ("เลขบัญชีแบบสุ่ม อีเมล วิธีเข้าสู่ระบบ และรหัสผู้ใช้ของคุณที่ผู้ให้บริการนั้น", "กู้คืน Pro และเครดิตในเครื่องอื่น ส่งใบเสร็จและเตือนต่ออายุ",
            "ชื่อ รูปโปรไฟล์ เบอร์โทร PIN"),
           ("เลขลูกค้าของระบบจ่ายเงิน เลขคำสั่งซื้อ สินค้า จำนวนเงิน สถานะ เวลาของเหตุการณ์ล่าสุด", "จับคู่การจ่ายเงินกับคำสั่งซื้อ คืนเงิน ทำบัญชี",
            "เลขบัตรหรือเลขบัญชีธนาคาร (ผู้ให้บริการจ่ายเงินเป็นคนเก็บ)"),
           ("แพ็กเกจ ช่องทาง วันเริ่มและวันหมดอายุ ชุดเครดิตและยอดคงเหลือ", "สิทธิ์ใช้งานและกระเป๋าเครดิตสองส่วน", "เป้าหมาย น้ำหนัก ค่าที่ตั้งไว้"),
           ("ประวัติเครดิต: เลขงานแบบสุ่ม ประเภทฟีเจอร์ จำนวนเครดิต เวลา จบอย่างไร และเลขรายการของเครือข่ายโฆษณา ถ้ามีเครดิตจากโฆษณาในอนาคต",
            "แสดงประวัติเครดิต ตรวจสอบเมื่อมีข้อโต้แย้ง ให้เครดิตจากโฆษณาแต่ละครั้งแค่ครั้งเดียว", "รูป ชื่ออาหาร สารอาหาร คำตอบของ AI โฆษณาที่แสดง")),
}
MONTHS = {"en": ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"),
          "th": ("มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม")}


def say(name: str, language: str, **values: object) -> str:
    text = TEXTS[name][0 if language == "en" else 1]
    return text.format(**values) if values else text
