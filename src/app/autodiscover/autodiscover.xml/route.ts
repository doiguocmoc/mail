import { resolveMailClientServerConfig } from "@/lib/mail-clients/config";

export const dynamic = "force-dynamic";

function xmlEscape(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function buildAutodiscoverXml(request: Request, email: string): string {
	const cfg = resolveMailClientServerConfig(request);
	return `<?xml version="1.0" encoding="utf-8"?>
<Autodiscover xmlns="http://schemas.microsoft.com/exchange/autodiscover/responseschema/2006">
  <Response xmlns="http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a">
    <User>
      <DisplayName>${xmlEscape(email || "LBK Mail")}</DisplayName>
    </User>
    <Account>
      <AccountType>email</AccountType>
      <Action>settings</Action>
      <Protocol>
        <Type>IMAP</Type>
        <Server>${xmlEscape(cfg.imapHost)}</Server>
        <Port>${cfg.imapPort}</Port>
        <LoginName>${xmlEscape(email)}</LoginName>
        <DomainRequired>off</DomainRequired>
        <SPA>off</SPA>
        <SSL>on</SSL>
        <AuthRequired>on</AuthRequired>
      </Protocol>
      <Protocol>
        <Type>SMTP</Type>
        <Server>${xmlEscape(cfg.smtpHost)}</Server>
        <Port>${cfg.smtpPort}</Port>
        <LoginName>${xmlEscape(email)}</LoginName>
        <DomainRequired>off</DomainRequired>
        <SPA>off</SPA>
        <Encryption>TLS</Encryption>
        <AuthRequired>on</AuthRequired>
        <UsePOPAuth>on</UsePOPAuth>
        <SMTPLast>off</SMTPLast>
      </Protocol>
    </Account>
  </Response>
</Autodiscover>`;
}

/** Microsoft Outlook Autodiscover endpoint (POST XML or GET). */
export async function POST(request: Request) {
	const body = await request.text().catch(() => "");
	const match = body.match(/<EMailAddress[^>]*>\s*([^<\s]+)\s*<\/EMailAddress>/i);
	const email = match?.[1] ?? "";
	return new Response(buildAutodiscoverXml(request, email), {
		status: 200,
		headers: {
			"Content-Type": "application/xml; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}

export async function GET(request: Request) {
	const email = new URL(request.url).searchParams.get("email") ?? "";
	return new Response(buildAutodiscoverXml(request, email), {
		status: 200,
		headers: {
			"Content-Type": "application/xml; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}
