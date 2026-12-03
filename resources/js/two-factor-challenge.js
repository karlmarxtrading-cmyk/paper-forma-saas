export function twoFactorChallenge() {
    return {
        showRecoveryInput: false,
        code: '',
        recovery_code: '',
        init() {
            this.showRecoveryInput = this.$el.dataset.recoveryError === 'true';
            if (!this.showRecoveryInput) this.focusOtp();
        },
        focusOtp() {
            this.$nextTick(() => this.$refs.otp?.querySelector('input')?.focus());
        },
        toggleInput() {
            this.showRecoveryInput = !this.showRecoveryInput;
            this.code = '';
            this.recovery_code = '';
            this.$nextTick(() => {
                if (this.showRecoveryInput) this.$refs.recovery_code?.focus();
                else this.focusOtp();
            });
        },
    };
}

const register = () => window.Alpine.data('twoFactorChallenge', twoFactorChallenge);
if (window.Alpine) register();
else document.addEventListener('alpine:init', register, { once: true });
