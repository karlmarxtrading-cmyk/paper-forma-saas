<?php

return [
    'retained' => array_values(array_filter(explode(',', (string) env('PAPERFORMA_RETAINED_STUDIO_VERSIONS', '')))),
];
