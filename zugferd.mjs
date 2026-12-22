// E-Rechnung: erzeugt die maschinenlesbaren Daten (ZUGFeRD / Factur-X, Profil EN 16931) zu einer Rechnung.
import { rechne } from "./public/rechnen.js";

const x = (s) => String(s ?? "").replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const eur = (c) => (c / 100).toFixed(2);
const tag = (n, v, attr = "") => (v === "" || v == null ? "" : `<ram:${n}${attr}>${x(v)}</ram:${n}>`);
const datum = (n, iso) => `<ram:${n}><udt:DateTimeString format="102">${iso.replace(/-/g, "")}</udt:DateTimeString></ram:${n}>`;
const EINHEIT = { "Stück": "H87", kg: "KGM" };
const adresse = (a) => `<ram:PostalTradeAddress>${tag("PostcodeCode", a.plz)}${tag("LineOne", a.strasse)}${tag("CityName", a.ort)}<ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>`;

export function zugferdXml(r) {
  const { betrieb: b, kunde: k } = r;
  const s = rechne(r.positionen);
  const zeilen = r.positionen.map((p, i) => {
    // Nettopreis darf nicht negativ sein; beim Storno ist deshalb die Menge negativ
    const einzel = p.menge ? s.zeilenNetto[i] / 100 / p.menge : 0;
    return `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>` +
      `<ram:SpecifiedTradeProduct>${tag("Name", p.name)}</ram:SpecifiedTradeProduct>` +
      `<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${einzel.toFixed(8)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>` +
      `<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${EINHEIT[p.einheit] || "C62"}">${p.menge}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>` +
      `<ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${p.mwst.toFixed(2)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>` +
      `<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${eur(s.zeilenNetto[i])}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>`;
  }).join("");
  const steuern = s.saetze.map((t) => `<ram:ApplicableTradeTax><ram:CalculatedAmount>${eur(t.steuer)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>${eur(t.netto)}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${t.satz.toFixed(2)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`).join("");
  const konto = b.iban ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${x(b.iban.replace(/\s/g, ""))}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>${b.bic ? `<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${x(b.bic.replace(/\s/g, ""))}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>` : ""}</ram:SpecifiedTradeSettlementPaymentMeans>` : "";
  const kontakt = b.telefon || b.email ? `<ram:DefinedTradeContact>${tag("PersonName", b.inhaber || b.name)}${b.telefon ? `<ram:TelephoneUniversalCommunication>${tag("CompleteNumber", b.telefon)}</ram:TelephoneUniversalCommunication>` : ""}${b.email ? `<ram:EmailURIUniversalCommunication>${tag("URIID", b.email)}</ram:EmailURIUniversalCommunication>` : ""}</ram:DefinedTradeContact>` : "";
  const steuerNr = (b.steuernummer ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${x(b.steuernummer)}</ram:ID></ram:SpecifiedTaxRegistration>` : "") + (b.ustid ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${x(b.ustid.replace(/\s/g, ""))}</ram:ID></ram:SpecifiedTaxRegistration>` : "");
  const zeitraum = r.lieferBis && r.lieferBis !== r.lieferdatum;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">` +
    `<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>` +
    `<rsm:ExchangedDocument><ram:ID>${x(r.nummer)}</ram:ID><ram:TypeCode>${r.storno ? 384 : 380}</ram:TypeCode>${datum("IssueDateTime", r.datum)}` +
    (r.storno ? `<ram:IncludedNote><ram:Content>Storno der Rechnung ${x(r.storno.nummer)}</ram:Content></ram:IncludedNote>` : "") + `</rsm:ExchangedDocument>` +
    `<rsm:SupplyChainTradeTransaction>${zeilen}` +
    `<ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty>${tag("Name", b.name + (b.inhaber ? ", Inh. " + b.inhaber : ""))}${kontakt}${adresse(b)}${steuerNr}</ram:SellerTradeParty>` +
    `<ram:BuyerTradeParty>${tag("Name", k.name)}${adresse(k)}${k.ustid ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${x(k.ustid.replace(/\s/g, ""))}</ram:ID></ram:SpecifiedTaxRegistration>` : ""}</ram:BuyerTradeParty></ram:ApplicableHeaderTradeAgreement>` +
    `<ram:ApplicableHeaderTradeDelivery>${`<ram:ActualDeliverySupplyChainEvent>${datum("OccurrenceDateTime", zeitraum ? r.lieferBis : r.lieferdatum)}</ram:ActualDeliverySupplyChainEvent>`}</ram:ApplicableHeaderTradeDelivery>` +
    `<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${konto}${steuern}` +
    (zeitraum ? `<ram:BillingSpecifiedPeriod>${datum("StartDateTime", r.lieferdatum)}${datum("EndDateTime", r.lieferBis)}</ram:BillingSpecifiedPeriod>` : "") +
    `<ram:SpecifiedTradePaymentTerms>${tag("Description", r.storno ? "Storno, keine Zahlung erforderlich" : b.zahlung)}</ram:SpecifiedTradePaymentTerms>` +
    `<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${eur(s.netto)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${eur(s.netto)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">${eur(s.steuer)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${eur(s.brutto)}</ram:GrandTotalAmount><ram:DuePayableAmount>${eur(s.brutto)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>` +
    (r.storno ? `<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>${x(r.storno.nummer)}</ram:IssuerAssignedID><ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${r.storno.datum.replace(/-/g, "")}</qdt:DateTimeString></ram:FormattedIssueDateTime></ram:InvoiceReferencedDocument>` : "") +
    `</ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`;
}

