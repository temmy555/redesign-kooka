import type { PublicPaymentMethod } from "./payment-instructions";

type BookingEmailLanguage = "id" | "en";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function publicUrl(path: string) {
  const baseUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(
    /\/$/u,
    "",
  );
  return `${baseUrl}${path}`;
}

export function buildBookingConfirmationEmail(input: {
  language: BookingEmailLanguage;
  bookingCode: string;
}) {
  const en = input.language === "en";
  return renderBookingEmail({
    ...input,
    subject:
      (en ? "Booking confirmed " : "Booking terkonfirmasi ") +
      input.bookingCode,
    intro: en
      ? "Payment has been verified and booking " +
        input.bookingCode +
        " is confirmed."
      : "Pembayaran telah diverifikasi dan booking " +
        input.bookingCode +
        " telah terkonfirmasi.",
    eyebrow: en ? "BOOKING CONFIRMED" : "BOOKING TERKONFIRMASI",
    title: en
      ? "Your stay is confirmed."
      : "Pemesanan Anda telah terkonfirmasi.",
    detail: en
      ? "Thank you for choosing KOOKA Residence Surabaya. We look forward to welcoming you."
      : "Terima kasih telah memilih KOOKA Residence Surabaya. Kami menantikan kedatangan Anda.",
  });
}

export function buildBookingCreatedEmail(input: {
  language: BookingEmailLanguage;
  bookingCode: string;
  totalIdr: number;
  deadline: Date | null;
  paymentMethods: PublicPaymentMethod[];
}) {
  const en = input.language === "en";
  const locale = en ? "en-GB" : "id-ID";
  const amount = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(input.totalIdr);
  const facts = [en ? "Total due: " + amount : "Total tagihan: " + amount];
  let detail = en
    ? "No payment is required. Use the link below to view your booking."
    : "Booking ini tidak memerlukan pembayaran. Gunakan tautan di bawah untuk melihat booking.";
  if (input.deadline) {
    const deadline =
      new Intl.DateTimeFormat(locale, {
        timeZone: "Asia/Jakarta",
        dateStyle: "long",
        timeStyle: "short",
        hourCycle: "h23",
      }).format(input.deadline) + " WIB";
    const methods = [...new Set(input.paymentMethods)]
      .map((method) =>
        method === "QRIS" ? "QRIS" : en ? "bank transfer" : "transfer bank",
      )
      .join(en ? " or " : " atau ");
    facts.push(
      (en ? "Payment methods: " : "Cara bayar: ") + methods,
      (en ? "Payment deadline: " : "Batas pembayaran: ") + deadline,
    );
    detail = en
      ? "Open View booking and enter the email address used for this booking. Use the bank details or QRIS code shown there, then send your proof of payment via WhatsApp from that page. We’ll email your confirmation after verification."
      : "Buka Lihat booking dan masukkan email yang dipakai saat booking. Bayar melalui rekening atau kode QRIS yang tertera, lalu kirim bukti bayar via WhatsApp dari halaman itu. Email konfirmasi dikirim setelah pembayaran diverifikasi.";
  }
  return renderBookingEmail({
    language: input.language,
    bookingCode: input.bookingCode,
    subject:
      (en ? "Booking received " : "Booking diterima ") + input.bookingCode,
    eyebrow: input.deadline
      ? en
        ? "AWAITING PAYMENT"
        : "MENUNGGU PEMBAYARAN"
      : en
        ? "BOOKING RECEIVED"
        : "BOOKING DITERIMA",
    title: en
      ? "We’ve received your booking."
      : "Booking Anda sudah kami terima.",
    intro: input.deadline
      ? en
        ? "Pay the total below before the deadline to keep your room reserved."
        : "Bayar sesuai total sebelum batas waktu agar kamar tetap tersedia untuk Anda."
      : en
        ? "Your booking details are below."
        : "Detail booking Anda tercantum di bawah.",
    facts,
    detail,
  });
}

function renderBookingEmail(input: {
  language: BookingEmailLanguage;
  bookingCode: string;
  subject: string;
  intro: string;
  eyebrow: string;
  title: string;
  detail: string;
  facts?: string[];
}) {
  const { subject, intro, eyebrow, title, detail, facts } = input;
  const isEnglish = input.language === "en";
  const button = isEnglish ? "View booking" : "Lihat booking";
  const help = isEnglish
    ? "Need assistance? Please contact our Front Office."
    : "Butuh bantuan? Silakan hubungi Front Office kami.";
  const bookingUrl = publicUrl(
    `/booking/lookup?code=${encodeURIComponent(input.bookingCode)}`,
  );
  const logoUrl = publicUrl("/images/kooka-logo-official.png");

  return {
    subject,
    text: facts
      ? [
          intro,
          (isEnglish ? "Booking code: " : "Kode booking: ") + input.bookingCode,
          ...facts,
          detail,
          button + ": " + bookingUrl,
        ].join("\n\n")
      : intro,
    html: `<!doctype html>
<html lang="${isEnglish ? "en" : "id"}">
  <body style="margin:0;background:#f3efe7;color:#153f35;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3efe7;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#fffdf8;border:1px solid #d9ded7;">
            <tr>
              <td style="background:#103c32;padding:24px 32px;">
                <img src="${escapeHtml(logoUrl)}" width="154" alt="KOOKA Residence" style="display:block;width:154px;max-width:100%;height:auto;background:#fffdf8;border-radius:5px;padding:6px 10px;" />
              </td>
            </tr>
            <tr>
              <td style="padding:42px 36px 16px;">
                <div style="color:#b85e41;font-size:12px;font-weight:700;letter-spacing:2px;line-height:1.5;">${escapeHtml(eyebrow)}</div>
                <h1 style="margin:14px 0 18px;color:#153f35;font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1.15;font-weight:400;">${escapeHtml(title)}</h1>
                <p style="margin:0;color:#536d66;font-size:16px;line-height:1.7;">${escapeHtml(intro)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:14px 36px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf1e9;border-left:4px solid #628269;">
                  <tr>
                    <td style="padding:20px 22px;">
                      <div style="color:#75857e;font-size:11px;font-weight:700;letter-spacing:1.6px;">BOOKING CODE</div>
                      <div style="margin-top:7px;color:#153f35;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.25;word-break:break-word;">${escapeHtml(input.bookingCode)}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 36px 38px;">
                ${facts?.map((fact) => '<p style="margin:0 0 10px;color:#153f35;font-size:15px;">' + escapeHtml(fact) + "</p>").join("") ?? ""}
                <p style="margin:0 0 24px;color:#536d66;font-size:15px;line-height:1.7;">${escapeHtml(detail)}</p>
                <a href="${escapeHtml(bookingUrl)}" style="display:inline-block;background:#153f35;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;letter-spacing:1.2px;padding:15px 24px;">${escapeHtml(button.toUpperCase())}</a>
              </td>
            </tr>
            <tr>
              <td style="border-top:1px solid #d9ded7;padding:22px 36px 28px;color:#73817c;font-size:12px;line-height:1.6;">
                ${escapeHtml(help)}<br />KOOKA Residence Surabaya · Darmo Permai Selatan XVI / 28, Surabaya
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}
