export function passkeyVerify() {
    return {
        supported: false,
        loading: false,
        error: null,
        onReady: null,
        optionsUrl: '',
        submitUrl: '',
        fallbackUrl: '',
        updateSupport() {
            this.supported = Boolean(window.Passkeys?.isSupported());
        },
        init() {
            // Alpine's $el can be the event's child button during a handler.
            // Capture the component-root routing data during initialization.
            this.optionsUrl = this.$el.dataset.optionsUrl;
            this.submitUrl = this.$el.dataset.submitUrl;
            this.fallbackUrl = this.$el.dataset.fallbackUrl;
            this.updateSupport();
            this.onReady = () => this.updateSupport();
            window.addEventListener('passkeys:ready', this.onReady, { once: true });
        },
        destroy() {
            window.removeEventListener('passkeys:ready', this.onReady);
        },
        async verify() {
            if (this.loading) return;
            this.loading = true;
            this.error = null;
            try {
                const response = await window.Passkeys.verify({
                    routes: {
                        options: this.optionsUrl,
                        submit: this.submitUrl,
                    },
                });
                window.Livewire.navigate(response.redirect || this.fallbackUrl);
            } catch (error) {
                if (error.constructor?.name !== 'UserCancelledError') this.error = error.message;
            } finally {
                this.loading = false;
            }
        },
    };
}

export function passkeyRegistration() {
    return {
        ...passkeyVerify(),
        showForm: false,
        name: '',
        loginUrl: '',
        get registerDisabled() {
            return this.loading || this.name.trim() === '';
        },
        getDefaultPasskeyName() {
            const agent = navigator.userAgent;
            const browser = [[/Edg|Edge/, 'Edge'], [/OPR|Opera|OPiOS/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]
                .find(([pattern]) => pattern.test(agent))?.[1];
            const system = [[/iPhone/, 'iPhone'], [/iPad|Macintosh(?=.*Mobile)/, 'iPad'], [/Android/, 'Android'], [/Mac/, 'Mac'], [/Windows/, 'Windows']]
                .find(([pattern]) => pattern.test(agent))?.[1];
            return [browser, system].filter(Boolean).join(' on ');
        },
        init() {
            this.loginUrl = this.$el.dataset.loginUrl;
            this.name = this.getDefaultPasskeyName();
            this.updateSupport();
            this.onReady = () => this.updateSupport();
            window.addEventListener('passkeys:ready', this.onReady, { once: true });
        },
        focusName() {
            this.$nextTick(() => this.$refs.passkeyNameInput?.focus());
        },
        async register() {
            if (this.registerDisabled) return;
            this.loading = true;
            this.error = null;
            try {
                await window.Passkeys.register({ name: this.name });
                this.name = '';
                this.showForm = false;
                // A new authenticator revokes the old session. Reauthenticate
                // explicitly rather than issuing another stale Livewire action.
                window.location.assign(this.loginUrl);
            } catch (error) {
                if (error.constructor?.name !== 'UserCancelledError') this.error = error.message;
            } finally {
                this.loading = false;
            }
        },
        cancel() {
            this.showForm = false;
            this.name = '';
            this.error = null;
        },
    };
}
