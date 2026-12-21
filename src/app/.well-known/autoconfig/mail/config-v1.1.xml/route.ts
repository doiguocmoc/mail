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

/**
 * Thunderbird / Mozilla Autoconfig v1.1 endpoint:
 * https://wiki.mozilla.org/Thunderbird:Autoconfiguration:ConfigFileFormat
 */
export async function GET(request: Request) {
	const cfg = resolveMailClientServerConfig(request);
	const url = new URL(request.url);
	const emailParam = url.searchParams.get("emailaddress") ?? "";
	const domain = emailParam.includes("@") ? emailParam.split("@")[1] : cfg.imapHost;

	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<clientConfig version="1.1">
  <emailProvider id="${xmlEscape(domain)}">
    <domain>${xmlEscape(domain)}</domain>
    <displayName>LBK Mail</displayName>
    <displayShortName>LBK Mail</displayShortName>
    <incomingServer type="imap">
      <hostname>${xmlEscape(cfg.imapHost)}</hostname>
      <port>${cfg.imapPort}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>${xmlEscape(cfg.smtpHost)}</hostname>
      <port>${cfg.smtpPort}</port>
      <socketType>STARTTLS</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>
    <outgoingServer type="smtp">
      <hostname>${xmlEscape(cfg.smtpHost)}</hostname>
      <port>${cfg.smtpsPort}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>
  </emailProvider>
</clientConfig>`;

	return new Response(xml, {
		status: 200,
		headers: {
			"Content-Type": "application/xml; charset=utf-8",
			"Cache-Control": "public, max-age=3600",
		},
	});
}
