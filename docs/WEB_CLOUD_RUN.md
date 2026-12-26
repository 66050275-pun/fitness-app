# เตรียมย้ายเว็บ NutriAI ไป Cloud Run

เจ้าของเลือก Cloud Run บนโดเมนของตัวเองตาม D11 ใน [แผนเฟส 2](PAYMENT_AND_CREDIT_PLAN.md) รอบนี้ทดสอบในเครื่องเท่านั้น ยังไม่ได้ย้าย DNS หรือเปิดขาย เว็บยังใช้ Streamlit เป็นเฟรมเวิร์กและใช้สะพานสแกนเดิม ส่วน Billing API แยกบริการและฐานข้อมูลตามเดิม

## สร้างและทดสอบในเครื่อง

ใช้ Docker, Git, Node 24 และ Chromium จากรากของ repository คำสั่งเตรียมไฟล์อ่านจาก commit ล่าสุดของสาขาที่เปิดอยู่ จึงต้อง commit การแก้ไขที่ต้องการทดสอบก่อน หากใช้ชุด build context ที่แตกจาก ZIP ให้ใช้โฟลเดอร์ที่มี Dockerfile เป็นค่า WEB_DIR และข้ามขั้นตอน context.sh

```sh
WEB_DIR="$(mktemp -d)/web"
bash deploy/web/context.sh "$WEB_DIR"
docker build -t nutriai-web:local "$WEB_DIR"
docker run --rm -d --name nutriai-web-test -p 127.0.0.1:8080:8080 nutriai-web:local
npm ci
npx playwright install chromium
node deploy/web/smoke.mjs
docker stop nutriai-web-test
```

ถ้ามี Chromium อยู่แล้วให้กำหนด CHROMIUM_PATH เป็นพาธของเบราว์เซอร์แทนการติดตั้ง การทดสอบสร้างโปรไฟล์ชั่วคราว เปิด 127.0.0.1 สร้างคลังใหม่ ดาวน์โหลดไฟล์เข้ารหัส เปิด localhost ซึ่งเป็นคนละ origin กู้คืน ปลดล็อกด้วย PIN เดิม และตรวจว่าคลังที่ส่งออกอีกครั้งใช้ salt เดิม ไม่ต้องใส่คีย์จริงหรือไฟล์ของผู้ใช้

อิมเมจสร้าง Vite ด้วย Node ในขั้น build เท่านั้น จากนั้นรัน Python ด้วยผู้ใช้ที่ไม่ใช่ root และอ่าน PORT ของ Cloud Run ตั้งค่า BILLING_MODE เป็น off โดยปริยาย ไม่มี Stripe หรือการรับเงินในอิมเมจ อย่าส่งโฟลเดอร์ทำงานทั้งหมดขึ้น Cloud Build และอย่าใส่ไฟล์ Secrets ลงในโฟลเดอร์ที่สร้าง

## แผนสำหรับผู้ดูแลเมื่ออนุมัติให้ขึ้นระบบในอนาคต

ตัวอย่างด้านล่างสร้างทรัพยากรที่มีค่าใช้จ่าย ยังไม่ต้องรันในรอบทดสอบนี้ ต้องมีโปรเจกต์และ Artifact Registry สำหรับเว็บ บัญชีบริการเฉพาะเว็บที่ไม่มีสิทธิ์อ่านฐานข้อมูลกระเป๋า และเลือก region ก่อน กำหนด PROJECT, REGION, REPOSITORY และ WEB_SA ให้ตรงกับทรัพยากรของเว็บ

```sh
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/${REPOSITORY}/nutriai-web:$(git rev-parse --short HEAD)"
gcloud builds submit "$WEB_DIR" --project "$PROJECT" --region "$REGION" --tag "$IMAGE"
gcloud run deploy nutriai-web --project "$PROJECT" --region "$REGION" \
  --image "$IMAGE" --service-account "$WEB_SA" --no-allow-unauthenticated \
  --port 8080 --timeout 3600 --memory 2Gi --max-instances 1 --session-affinity \
  --set-env-vars BILLING_MODE=off
```

1. ทดสอบ revision แบบจำกัดสิทธิ์ก่อน ใช้ HTTPS บนโดเมนจริงผ่านตัวรับส่งที่รองรับ WebSocket เช่น HTTPS Load Balancer กับ serverless NEG ตรวจใบรับรอง DNS และการเชื่อมต่อใหม่เมื่อหมดเวลา ปิดการแคชหน้าที่มีข้อมูลเซสชัน และกำหนด ingress ให้รับเฉพาะช่องทางที่ตั้งใจ เปิดให้คนทั่วไปเข้าถึงเมื่ออนุมัติแยกต่างหากเท่านั้น
2. ถ้าจะทดสอบเครดิตทดลอง ให้เพิ่ม origin ที่ตรงกับโดเมน HTTPS ใน APP_ORIGINS ของ Billing API ตาม [คู่มือ](BILLING_SETUP.md) คง origin เดิมในช่วงย้ายถ้ายังต้องใช้ เก็บ BILLING_SERVICE_KEY และ MAXPLUS_API_KEY ใน Secret Manager ให้สิทธิ์เว็บเฉพาะ secret ที่ต้องใช้ กำหนด BILLING_API_URL และทดสอบโหมด optional ด้วยบัญชีทดสอบก่อน ห้ามใช้กุญแจเซ็น token ของ Billing API ในเว็บ
3. หนึ่ง instance และ session affinity ลดความเสี่ยงขณะทดสอบ แต่ไม่รับประกันว่าเซสชันจะอยู่เสมอ ตัวจำกัดการใช้งานและผลสแกนชั่วคราวอยู่ในหน่วยความจำ ต้องทดสอบการหลุด การเปลี่ยน revision และการคืนเครดิตกรณีผลหายก่อนขยายระบบ อย่าใช้จำนวน instance เป็นหลักประกันเพดานต้นทุน
4. แจ้งผู้ใช้ที่เว็บเดิมให้เปิดข้อมูลและความเป็นส่วนตัว ส่งออกไฟล์เข้ารหัส และเลือกภาพเต็มถ้าต้องการ เก็บไฟล์กับ PIN แยกกัน เปิดโดเมนจริงแล้วกู้คืนจากหน้าปลดล็อกก่อนสร้างคลังใหม่ ตรวจรายการอาหาร การฝึก และภาพให้ครบ เก็บเว็บเดิมไว้จนยืนยันผล การลงชื่อเข้าใช้เครดิตไม่ย้ายข้อมูลสุขภาพ ห้ามขอไฟล์สำรองหรือ PIN จากผู้ใช้
5. หากมีปัญหา ให้ส่ง traffic กลับไป revision ที่ทดสอบแล้วบน origin เดิม การเปลี่ยน DNS ไม่ย้ายคลังข้าม origin ถ้าเริ่มบันทึกที่เว็บใหม่แล้วให้สำรองข้อมูลก่อนสลับ ห้ามล้างข้อมูลเบราว์เซอร์เพื่อแก้ปัญหา
6. ตรวจ [รายงานต้นทุน](BILLING_SETUP.md#ต้นทุนก่อนกำหนดราคาแพ็ก-q6) และรอข้อสรุป P3, P7, P9, Q3–Q6 การผ่านการทดสอบนี้ไม่อนุมัติการเปิดขายหรือรับชำระเงิน
