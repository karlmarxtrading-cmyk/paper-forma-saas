<?php

return ['common' => [
    'Content-Security-Policy' => 'default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; font-src \'self\' data: blob:; connect-src \'self\'; frame-src \'self\' blob:; worker-src \'self\' blob:; object-src \'none\'; base-uri \'none\'; form-action \'none\'; frame-ancestors \'self\'',
    'X-Content-Type-Options' => 'nosniff',
    'Referrer-Policy' => 'no-referrer',
    'Permissions-Policy' => 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy' => 'same-origin',
], 'frame' => 'default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'none\'; connect-src \'none\'; frame-src \'none\'; worker-src \'self\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'; frame-ancestors \'self\''];
