<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

final class PaymentOrder extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';
}
