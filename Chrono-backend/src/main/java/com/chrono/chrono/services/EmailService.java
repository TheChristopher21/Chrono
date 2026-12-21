package com.chrono.chrono.services;

import com.chrono.chrono.dto.ApplicationData;
import com.chrono.chrono.dto.ContactMessage;
import com.chrono.chrono.entities.Payslip;
import com.chrono.chrono.entities.User;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

@Service
public class EmailService {

    private static final Logger logger = LoggerFactory.getLogger(EmailService.class);

    private final JavaMailSender mailSender;

    @Autowired
    public EmailService(JavaMailSender mailSender) {
        this.mailSender = mailSender;
    }

    public void sendRegistrationMail(ApplicationData data) {
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom("siefertchristopher@chrono-logisch.ch");
        message.setTo("siefertchristopher@chrono-logisch.ch");
        message.setSubject("Neue Firmenbewerbung: " + data.getCompanyName());

        StringBuilder mailText = new StringBuilder();
        mailText.append("Es hat eine neue Firmenbewerbung stattgefunden:\n\n")
                .append("Firma: ").append(data.getCompanyName()).append("\n")
                .append("Ansprechpartner: ").append(data.getContactName()).append("\n")
                .append("E-Mail: ").append(data.getEmail()).append("\n")
                .append("Telefon: ").append(data.getPhone()).append("\n");

        // Baukastenmodell: Features ausgeben
        if (data.getSelectedFeatureNames() != null && !data.getSelectedFeatureNames().isEmpty()) {
            mailText.append("Gewählte Module: ").append(String.join(", ", data.getSelectedFeatureNames())).append("\n");
        } else if (data.getFeatureSummary() != null) {
            mailText.append("Gewählte Module: ").append(data.getFeatureSummary()).append("\n");
        } else if (data.getSelectedFeatures() != null) {
            mailText.append("Gewählte Module (Keys): ").append(String.join(", ", data.getSelectedFeatures())).append("\n");
        }
        if (data.getCompanyId() != null) {
            mailText.append("Freigeschaltet für Company-ID: ").append(data.getCompanyId()).append("\n");
        }

        if (data.getEmployeeCount() != null) {
            mailText.append("Mitarbeiteranzahl: ").append(data.getEmployeeCount()).append("\n");
        }
        if (data.getBillingPeriod() != null) {
            mailText.append("Abrechnung: ").append(data.getBillingPeriod()).append("\n");
        }
        if (data.getCalculatedPrice() != null) {
            mailText.append("Geschätzter Preis: ").append(data.getCalculatedPrice()).append(" CHF\n");
        }
        if (Boolean.TRUE.equals(data.getIncludeOptionalTraining())) {
            mailText.append("Optionales Intensiv-Onboarding: ").append(data.getOptionalTrainingCost()).append(" CHF\n");
        }
        mailText.append("\nWeitere Infos:\n").append(data.getAdditionalInfo());

        message.setText(mailText.toString());
        sendSafely(message, "registration");
    }

    public void sendContactMail(ContactMessage contact) {
        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setFrom("siefertchristopher@chrono-logisch.ch");
        msg.setTo("siefertchristopher@chrono-logisch.ch");
        msg.setSubject("Kontaktanfrage von " + contact.getName());
        String text = "Name: " + contact.getName() + "\n" +
                "E-Mail: " + contact.getEmail() + "\n\n" +
                contact.getMessage();
        msg.setText(text);
        sendSafely(msg, "contact");
    }

    public void sendPayslipGeneratedMail(User user, Payslip payslip) {
        if (user.getEmail() == null || !user.isEmailNotifications()) return;

        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setFrom("siefertchristopher@chrono-logisch.ch");
        msg.setTo(user.getEmail());
        msg.setSubject("Neue Gehaltsabrechnung bereit");
        msg.setText("Ihre Abrechnung vom " + payslip.effectiveWorkPeriodStart() + " bis " + payslip.effectiveWorkPeriodEnd() + " ist erstellt.");
        sendSafely(msg, "payslip-generated");
    }

    public void sendPayslipApprovedMail(User user, Payslip payslip) {
        if (user.getEmail() == null || !user.isEmailNotifications()) return;

        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setFrom("siefertchristopher@chrono-logisch.ch");
        msg.setTo(user.getEmail());
        String subject = payslip.isHoursOnly() ? "Stundenabschluss freigegeben" : "Gehaltsabrechnung freigegeben";
        String document = payslip.isHoursOnly() ? "Ihr Stundenabschluss" : "Ihre Abrechnung";
        if (payslip.isRecordedHoursPayout()) {
            subject = "Beleg zur Stundenauszahlung freigegeben";
            document = "Ihr Beleg zur Stundenauszahlung";
        }
        msg.setSubject(subject);
        msg.setText(document + " vom " + payslip.effectiveWorkPeriodStart() + " bis " + payslip.effectiveWorkPeriodEnd() + " wurde freigegeben.");
        sendSafely(msg, "payslip-approved");
    }

    public void sendOperationalAlert(String recipient, String subject, String text) {
        if (recipient == null || recipient.isBlank() || text == null || text.isBlank()) {
            return;
        }
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom("siefertchristopher@chrono-logisch.ch");
        message.setTo(recipient.trim());
        message.setSubject(subject == null || subject.isBlank() ? "Chrono Betriebsalarm" : subject);
        message.setText(text);
        sendSafely(message, "operational-alert");
    }

    /** Durable dispatchers must observe SMTP failures before acknowledging delivery. */
    public void sendOperationalAlertChecked(String recipient, String subject, String text) {
        if (recipient == null || recipient.isBlank() || text == null || text.isBlank()) {
            throw new IllegalArgumentException("Operational alert recipient and message are required.");
        }
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom("siefertchristopher@chrono-logisch.ch");
        message.setTo(recipient.trim());
        message.setSubject(subject == null || subject.isBlank() ? "Chrono Betriebsalarm" : subject);
        message.setText(text);
        mailSender.send(message);
    }

    private void sendSafely(SimpleMailMessage message, String context) {
        try {
            mailSender.send(message);
        } catch (MailException ex) {
            logger.error("Failed to send {} email.", context, ex);
        }
    }
}
