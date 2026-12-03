<?php

return [
    'production_approved' => env('PAPERFORMA_STUDIO_PRODUCTION_APPROVED', false),
    'origin' => env('PAPERFORMA_STUDIO_ORIGIN'),
    'staging_enabled' => env('PAPERFORMA_STUDIO_STAGING', false),
    // Reserved for isolated automated tests.
    'fixture_enabled' => env('PAPERFORMA_STUDIO_FIXTURE', false),
];
