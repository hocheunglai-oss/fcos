import { writeFileSync } from 'node:fs';

const [rawOrigin,output,mode,...extra] = process.argv.slice(2);
const startup = ['--startup-local', '--startup-hosted'].includes(mode);
const productionPilot = mode === '--production-pilot';
const pinnedOrigin = productionPilot ? 'https://fcos.fcuno.com'
  : mode === '--startup-hosted' ? 'https://fcos-outlook-startup-pilot.vercel.app' : 'https://localhost:9443';
const origin = new URL(rawOrigin || 'https://invalid.invalid');
if (extra.length || (mode && !startup && !productionPilot) || !output || rawOrigin !== origin.origin || origin.protocol !== 'https:' ||
    (startup || productionPilot ? origin.origin !== pinnedOrigin : !/^fcos-[a-z0-9-]+\.vercel\.app$/u.test(origin.hostname))) {
  throw new Error('Pass the verified FCOS origin for this mode and a new output XML path.');
}
const id = productionPilot ? '3d3cafb1-9740-54f5-a4f4-b8ce5b3c3fec' : mode === '--startup-hosted' ? '1617e128-63e5-48ac-8bf2-0f956d72dbcb'
  : startup ? '053dc951-9548-4be8-8489-dc384108e84f' : '1a222c7f-074c-4719-8273-55739554592a';
const name = productionPilot ? 'FCOS NOM B Filing Pilot' : startup ? 'FCOS NOM B Startup Pilot' : 'FCOS NOM B Preview';
const buttonId = productionPilot ? 'NomB.OpenPilot' : 'NomB.OpenPreview';
const tip = productionPilot ? 'Review the email body or a PDF attachment in the dedicated FCOS filing pilot.'
  : 'Review the email body or a PDF attachment on the protected FCOS preview.';
const page = startup ? 'nom-b-startup' : 'nom-b';
const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0" xsi:type="MailApp">
  <Id>${id}</Id>
  <Version>1.0.0.1</Version>
  <ProviderName>FCOS</ProviderName>
  <DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="${name}"/>
  <Description DefaultValue="Review the email body or a PDF attachment before filing NOM B in FCOS."/>
  <SupportUrl DefaultValue="${origin.origin}/"/>
  <AppDomains><AppDomain>${origin.origin}</AppDomain></AppDomains>
  <Hosts><Host Name="Mailbox"/></Hosts>
  <Requirements><Sets><Set Name="Mailbox" MinVersion="1.8"/></Sets></Requirements>
  <FormSettings>
    <Form xsi:type="ItemRead"><DesktopSettings><SourceLocation DefaultValue="${origin.origin}/outlook/${page}.html"/><RequestedHeight>450</RequestedHeight></DesktopSettings></Form>
  </FormSettings>
  <Permissions>ReadItem</Permissions>
  <Rule xsi:type="ItemIs" ItemType="Message" FormType="Read"/>
  <DisableEntityHighlighting>false</DisableEntityHighlighting>
  <VersionOverrides xmlns="http://schemas.microsoft.com/office/mailappversionoverrides" xsi:type="VersionOverridesV1_0">
    <Requirements><bt:Sets DefaultMinVersion="1.8"><bt:Set Name="Mailbox"/></bt:Sets></Requirements>
    <Hosts>
      <Host xsi:type="MailHost">
        <DesktopFormFactor>
          <FunctionFile resid="NomB.Pane"/>
          <ExtensionPoint xsi:type="MessageReadCommandSurface">
            <OfficeTab id="TabDefault">
              <Group id="NomB.MessageRead">
                <Label resid="NomB.Group"/>
                <Control xsi:type="Button" id="${buttonId}">
                  <Label resid="NomB.Label"/>
                  <Supertip>
                    <Title resid="NomB.Label"/>
                    <Description resid="NomB.Tip"/>
                  </Supertip>
                  <Icon>
                    <bt:Image size="16" resid="NomB.Icon16"/>
                    <bt:Image size="32" resid="NomB.Icon32"/>
                    <bt:Image size="80" resid="NomB.Icon80"/>
                  </Icon>
                  <Action xsi:type="ShowTaskpane"><SourceLocation resid="NomB.Pane"/></Action>
                </Control>
              </Group>
            </OfficeTab>
          </ExtensionPoint>
        </DesktopFormFactor>
      </Host>
    </Hosts>
    <Resources>
      <bt:Images>
        <bt:Image id="NomB.Icon16" DefaultValue="${origin.origin}/favicon.svg"/>
        <bt:Image id="NomB.Icon32" DefaultValue="${origin.origin}/favicon.svg"/>
        <bt:Image id="NomB.Icon80" DefaultValue="${origin.origin}/favicon.svg"/>
      </bt:Images>
      <bt:Urls><bt:Url id="NomB.Pane" DefaultValue="${origin.origin}/outlook/${page}.html"/></bt:Urls>
      <bt:ShortStrings>
        <bt:String id="NomB.Group" DefaultValue="FCOS"/>
        <bt:String id="NomB.Label" DefaultValue="${name}"/>
      </bt:ShortStrings>
      <bt:LongStrings><bt:String id="NomB.Tip" DefaultValue="${tip}"/></bt:LongStrings>
    </Resources>
  </VersionOverrides>
</OfficeApp>
`;
writeFileSync(output,manifest,{flag:'wx',mode:0o600});
