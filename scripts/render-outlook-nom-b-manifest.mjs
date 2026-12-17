import { writeFileSync } from 'node:fs';

const [rawOrigin,output,...extra] = process.argv.slice(2);
const origin = new URL(rawOrigin || 'https://invalid.invalid');
if (extra.length || !output || rawOrigin !== origin.origin || origin.protocol !== 'https:' ||
    !/^fcos-[a-z0-9-]+\.vercel\.app$/u.test(origin.hostname)) {
  throw new Error('Pass the verified FCOS protected Preview HTTPS origin and a new output XML path.');
}
const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="MailApp">
  <Id>1a222c7f-074c-4719-8273-55739554592a</Id>
  <Version>1.0.0.0</Version>
  <ProviderName>FCOS</ProviderName>
  <DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="FCOS NOM B Preview"/>
  <Description DefaultValue="Review the email body or a PDF attachment before filing NOM B in FCOS."/>
  <SupportUrl DefaultValue="${origin.origin}/"/>
  <AppDomains><AppDomain>${origin.origin}</AppDomain></AppDomains>
  <Hosts><Host Name="Mailbox"/></Hosts>
  <Requirements><Sets><Set Name="Mailbox" MinVersion="1.8"/></Sets></Requirements>
  <FormSettings>
    <Form xsi:type="ItemRead"><DesktopSettings><SourceLocation DefaultValue="${origin.origin}/outlook/nom-b.html"/><RequestedHeight>450</RequestedHeight></DesktopSettings></Form>
  </FormSettings>
  <Permissions>ReadItem</Permissions>
  <Rule xsi:type="ItemIs" ItemType="Message" FormType="Read"/>
  <DisableEntityHighlighting>false</DisableEntityHighlighting>
</OfficeApp>
`;
writeFileSync(output,manifest,{flag:'wx',mode:0o600});
