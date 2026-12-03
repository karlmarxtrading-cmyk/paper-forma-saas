// Secrets remain in local inputs and transient action arguments, never in a
// Livewire public property or snapshot. External methods work with Alpine CSP.
export function accountSecurity() {
    return {
        saving: false,
        code: '',
        copied: false,

        focusVerificationInput() {
            this.$nextTick(() => this.$el.querySelector('input')?.focus());
        },

        async copySetupKey() {
            try {
                await navigator.clipboard.writeText(this.$refs.setupKey.value);
                this.copied = true;
                setTimeout(() => { this.copied = false; }, 1500);
            } catch {
                this.copied = false;
            }
        },

        get confirmationDisabled() {
            return this.saving || this.code.length !== 6;
        },

        async saveProfile() {
            if (this.saving) return;
            this.saving = true;
            const password = this.$refs.currentPassword;
            const code = this.$refs.adminCode;
            try {
                await this.$wire.updateProfileInformation(password.value, code?.value ?? '');
            } finally {
                password.value = '';
                if (code) code.value = '';
                this.saving = false;
            }
        },

        async savePassword() {
            if (this.saving) return;
            this.saving = true;
            const fields = [this.$refs.currentPassword, this.$refs.newPassword, this.$refs.passwordConfirmation];
            try {
                await this.$wire.updatePassword(...fields.map((field) => field.value));
            } finally {
                fields.forEach((field) => { field.value = ''; });
                this.saving = false;
            }
        },

        async deleteAccount() {
            if (this.saving) return;
            this.saving = true;
            const password = this.$refs.deletionPassword;
            try {
                await this.$wire.deleteUser(password.value);
            } finally {
                password.value = '';
                this.saving = false;
            }
        },

        async confirmMfa() {
            if (this.saving) return;
            this.saving = true;
            try {
                await this.$wire.confirmTwoFactor(this.code);
            } finally {
                this.code = '';
                this.saving = false;
            }
        },
    };
}

const register = () => window.Alpine.data('accountSecurity', accountSecurity);
if (window.Alpine) {
    register();
} else {
    document.addEventListener('alpine:init', register, { once: true });
}
