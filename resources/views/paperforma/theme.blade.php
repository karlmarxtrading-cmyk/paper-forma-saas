<label class="theme-picker"><span>{{ app()->getLocale() === 'en' ? 'Theme' : 'Tema' }}</span>
<select data-theme-picker><option value="system">{{ app()->getLocale() === 'en' ? 'System' : 'Sistem' }}</option><option value="light">{{ app()->getLocale() === 'en' ? 'Light' : 'Terang' }}</option><option value="dark">{{ app()->getLocale() === 'en' ? 'Dark' : 'Gelap' }}</option></select></label>
