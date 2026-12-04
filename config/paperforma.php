<?php

return [
    'checkout_enabled' => env('PAPERFORMA_CHECKOUT_ENABLED', false),
    'business_approved' => env('PAPERFORMA_BUSINESS_APPROVED', false),
    'review_enabled' => env('PAPERFORMA_REVIEW_ENABLED', false),
    'policy_version' => env('PAPERFORMA_POLICY_VERSION', 'review'),
    'fee_policy' => env('PAPERFORMA_FEE_POLICY'),
    'terms' => env('PAPERFORMA_PAYMENT_TERMS'),
    // Only explicitly identified reverse proxies may supply forwarding metadata.
    'trusted_proxies' => array_values(array_filter(array_map('trim', explode(',', (string) env('PAPERFORMA_TRUSTED_PROXIES', ''))))),
    'require_trusted_proxy' => env('PAPERFORMA_REQUIRE_TRUSTED_PROXY', false),
    'whatsapp' => ['Mursofi' => '628978197222', 'Malvin' => '64223079076'],
    'methods' => [
        'bca-malvin' => ['bank' => 'BCA', 'account' => '8705485387', 'settlement_account' => 'bca-8705485387', 'recipient' => 'Malvin Gandi', 'currency' => 'IDR', 'amount' => 20000000, 'label' => 'Rp200.000'],
        'anz-malvin' => ['bank' => 'ANZ Bank', 'account' => '06-0323-0820265-00', 'settlement_account' => 'anz-060323082026500', 'recipient' => 'Malvin Gandi', 'currency' => 'NZD', 'amount' => 2000, 'label' => 'NZD 20'],
        'bca-mursofi' => ['bank' => 'BCA', 'account' => '553-088-7962', 'settlement_account' => 'bca-5530887962', 'recipient' => 'Mursofi', 'currency' => 'IDR', 'amount' => 20000000, 'label' => 'Rp200.000'],
    ],
];
