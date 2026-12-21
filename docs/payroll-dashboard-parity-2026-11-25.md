# Abrechnungsfunktionen in beiden Dashboards geprüft - 25. November 2026

Die vorhandenen neuen Payroll-Felder und Aktionen sind im klassischen und im neuen Dashboard erreichbar. In den geprüften Formularzweigen bestehen keine Unterschiede bei Beschriftungen, Feldtypen, Pflichtangaben, deaktivierten Feldern oder Auswahlmöglichkeiten. Die tatsächlich erstellten Abrechnungen und Rückrechnungen liefern in beiden Oberflächen dieselben Ergebnisse. Eine Änderung an der Anwendungslogik war dafür nicht erforderlich.

## Umgebung und Zugang

- Ausschliesslich lokale Prüfung mit synthetischen Daten: separate MySQL-Datenbank `chrono_dashboard_parity_20261125` auf `127.0.0.1:13325`, Backend `18094`/Management `18095`, Vite `localhost:5178`.
- Ausgangspunkt: vorhandenes synthetisches Testbackup mit 16 Abrechnungen; lokale Migration bis V58 und getrennte Testpersonen für beide Oberflächen. Keine Verbindung zum Live-Server, keine Änderungen an Live-Daten und kein Deployment.
- Klassisches Dashboard: Anmeldung als Firmenadmin. Neues Dashboard: Anmeldung als Superadmin und ausdrückliche Firmenauswahl. `/admin/dashboard-neu` ist derzeit durch `ROLE_SUPERADMIN` geschützt; die Seitenberechtigungen bleiben zusätzlich wirksam.
- Beide Oberflächen öffnen die gemeinsamen Seiten `/admin/company-settings` und `/admin/payslips`. Im neuen Dashboard wurden die Seiten über die Arbeitsplatz-Navigation aufgerufen, im klassischen ohne diese Navigation.

## Sichtbarkeit und Bedienung

Im echten Browser wurden pro Oberfläche zwölf Formularzustände mit jeweils 63 bis 150 sichtbaren Feldern verglichen. Der vollständige Feldvertrag war in allen zwölf Zuständen identisch. Dazu gehören:

- Zeitlich gültige Firmenversicherungen, BU/NBU/KTG/FAK, KTG-Deckungsgrenzen und Versicherungspools sowie persönliche BVG-Beiträge.
- Persönliche CH-/DE-Lohnregeln, Quellensteuerkanton und Tarif, weitere Erwerbseinkünfte und Pensumsangaben, Monats- und Stundenlohn, bezahlte Abwesenheiten, Ferienabgeltung, Teilmonatsregeln und Vertragswahl zum 13. Monatslohn.
- Deutsche ELStAM-/SV-Angaben, Pflegeversicherungsmerkmale, Vorbeschäftigung und Mehrfachbeschäftigung mit aggregierten oder datierten Grundlagen.
- Eröffnungswerte, Versicherungs- und Kantonszuordnungen sowie Berichtigung einer bereits verwendeten Eröffnung mit Grund und Verrechnungsdatum.
- Monatliche Grundlagen: Abwesenheiten, Nachzahlungen, Einmalzahlungen, rückwirkende Lohnerhöhung, zusätzliche BVG-Beiträge, ursprüngliche und neue Versicherungsabschnitte, historische SV-Grundlagen und bestätigte Originalwerte für 2025.
- Rückrechnung freigegebener Abrechnungen, Korrekturgrund und Verrechnungsdatum. Die zusätzlichen Nachweise bei jahresübergreifender DE-Korrektur wurden sichtbar gemacht und verglichen; es wurde keine Berechnung für 2027 ausgelöst.
- Abrechnungsassistent einschliesslich Überstundenauszahlung: `2:30` lässt sich in beiden Oberflächen gleich eingeben; ohne gewählte Person bleibt die Erstellung gesperrt.

Unvollständige Eröffnungswerte werden durch Pflichtfeldvalidierung am Speichern gehindert. Bedingte Felder erscheinen bei der jeweiligen Vertrags-/Länderwahl. Historische Originalmonate erlauben keine neuen Zahlungen oder Abwesenheiten als vermeintliche Originalwerte.

Bei 390 × 844 Pixeln wurden Abrechnungsliste und Firmeneinstellungen in beiden Oberflächen geprüft. Die Seite blieb 390 Pixel breit; geprüfte sichtbare Formularfelder ragten nicht über den Bildschirm hinaus. Die neue mobile Navigation ist über «Schnellzugriff & mehr» erreichbar.

## Tatsächlich gespeicherte und berechnete Fälle

Firmenversicherung, persönliche Lohnregeln, BVG, Eröffnungen und Monatsgrundlagen wurden in beiden Oberflächen über die echten Formulare gespeichert und durch erfolgreiche API-Antworten bestätigt. Anschliessend wurden die folgenden Fälle jeweils über Vorschau, Erstellung, Freigabe und PDF-Aufruf geprüft:

| Fall | Brutto | Netto klassisch | Netto neu | Belege klassisch / neu |
| --- | ---: | ---: | ---: | --- |
| CH-Nachzahlung im März 2026 für Dezember 2025 | CHF 500.00 | CHF 398.55 | CHF 398.55 | 17 / 22 |
| CH-Nachzahlung im März 2026 für Januar vor der Eröffnungsgrenze | CHF 500.00 | CHF 402.45 | CHF 402.45 | 18 / 23 |
| DE-Nachzahlung im März 2026 für Dezember 2025 | EUR 500.00 | EUR 391.25 | EUR 391.25 | 19 / 24 |

Die CH-Ergebnisse enthalten jeweils CHF 32.00 zusätzliche AHV/ALV und CHF 69.45 bzw. CHF 65.55 Quellensteuerdifferenz. Der DE-Fall enthält EUR 108.75 zusätzliche Arbeitnehmer-SV. Die Nettoergebnisse wurden gegen diese erwarteten Komponenten und abschliessend gegen die Datenbank geprüft.

Zusätzlich in beiden Oberflächen ausgeführt:

- Eröffnungsberichtigung der ursprünglichen Januar-Quellensteuer von CHF 276.00 auf CHF 270.00: neue Eröffnung plus Korrekturlauf, vollständige Freigabe und PDF. Die Differenzbelege 20/25 enthalten jeweils CHF -6.00 netto; der korrigierte Monatsstand beträgt CHF 396.45. Die Originalbelege 18/23 bleiben bei CHF 402.45.
- Standardrückrechnung eines freigegebenen DE-Belegs mit unveränderten Grundlagen: Differenzbelege 21/26 mit EUR 0.00, vollständige Freigabe; die Originale 19/24 bleiben bestehen.
- Die sechs neuen Monatsbelege und vier Differenzbelege sind in der lokalen Datenbank freigegeben und gesperrt. Keine dieser Freigaben hat eine Überstundenauszahlung ausgelöst. Die sechs Testpersonen behalten jeweils ihren vorab gesetzten Zeitsaldo von -45 Minuten.

Die PDF-Aufrufe der sechs Monatsbelege und der beiden Eröffnungsdifferenzen antworteten mit HTTP 200 und gültigen PDF-Dateien. Alle zehn lokal gespeicherten PDFs liessen sich vollständig textuell lesen. CH-Nachzahlung, DE-Nachzahlung und Eröffnungsdifferenz wurden zusätzlich über sämtliche Seiten gerendert und visuell auf lesbare Beträge und Tabellen geprüft.

## Bestandsschutz

Die 16 übernommenen Testabrechnungen und ihre Zeilen in `payslip_earnings`, `payslip_deductions` und `payslip_employer_contribs` wurden vor und nach dem Browserlauf deterministisch exportiert. Beide Exporte sind bytegleich, SHA-256:

`70bc17b8f6caaf80ab0bdd9665eb7cf6fdbf9ccb3f138b33db2d1a30eb8165bb`

Dieser Nachweis bezieht sich auf die lokale Testkopie. Live-Abrechnungen wurden weder gelesen noch verändert.

## Automatische Absicherung und Nachweise

- Neue Datei `Chrono-frontend/src/components/__tests__/PayrollDashboardParity.test.jsx`: 13 Regressionstests mit echter Einstellungsseite und echter Dashboard-Modulhülle. Geprüft werden bedingte Felder, Speichernutzdaten und Erhalt ungespeicherter Eingaben beim Hüllenwechsel.
- Zusammen mit den sechs vorhandenen Modulhüllentests: 19/19 bestanden.
- Gesamte Frontend-Suite: 725/725 Tests in 103 Dateien bestanden. Frontend-Produktionsbuild erfolgreich.
- Aktuelle Backendquellen mit JDK 17 kompiliert; reale lokale API-/Datenbankabläufe wie oben durchgeführt. Die vollständige Backend-Testsuite wurde für diesen reinen UI-Paritätsvergleich nicht erneut ausgeführt; es wurden keine Backend- oder Produktdateien geändert.
- Lokale Rohbelege unter `output/playwright/`: `dashboard-parity-field-comparison.json`, die `classic`-/`new`-Formularinventare, Konfigurations-/Monatsgrundlagen-/Abrechnungsergebnisse, Rückrechnungsnachweise, mobile Screenshots, `dashboard-parity-final-db-check.txt` und die Frontend-Test-/Buildlogs. Überstundenassistent und Rückrechnungsdialog wurden zusätzlich separat verglichen.

## Grenzen und Nebenbefunde

Die Prüfung bestätigt die UI-Parität und die genannten tatsächlichen Abläufe. Sie ersetzt keine erneute fachliche Einzelprüfung jeder denkbaren Kombination von Steuer-, Versicherungs- und Vertragsregeln. Die bereits dokumentierten fachlichen Grenzen aus `payroll-readiness-2026-11-06-v8.md`, insbesondere fehlende 2027-Tarife und benötigte betriebliche Originalangaben, gelten weiterhin.

Ausserhalb der geprüften Payroll-Aktionen protokollierte die lokale Oberfläche HTTP 404 für `/api/changelog/latest`. Ein Hintergrundlauf zur Bereinigung abgelaufener synthetischer Demo-Daten scheiterte an einer Fremdschlüsselreferenz und wurde zurückgerollt. Diese Nebenbefunde führten zu keinem fehlgeschlagenen Payroll-Speicher-, Vorschau-, Freigabe- oder PDF-Aufruf und zu keiner Veränderung der 16 übernommenen Abrechnungen.

Es wurden nur die Regressionstests und dieser Prüfbericht ergänzt. Die für diese Prüfung gestarteten Browser und lokalen Dienste wurden nach Abschluss beendet. Nichts wurde live geschaltet.
