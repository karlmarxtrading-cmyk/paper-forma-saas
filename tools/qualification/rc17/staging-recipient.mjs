// Staging Mailpit accepts the reserved QA domain. Local runs use the array mailer.
export function isStagingRecipient(email) {
    return typeof email==='string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}@paperforma\.invalid$/.test(email) && !/\s/.test(email);
}
