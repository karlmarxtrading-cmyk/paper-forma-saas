<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $t) {
            $t->boolean('payment_admin')->default(false);
            $t->boolean('suspended')->default(false);
        });
        Schema::create('payment_orders', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignId('user_id')->constrained();
            $t->uuid('request_key');
            $t->unique(['user_id', 'request_key']);
            $t->string('method');
            $t->json('snapshot');
            $t->string('status')->index();
            $t->json('claim')->nullable();
            $t->text('review_note')->nullable();
            $t->timestamp('instruction_expires_at');
            $t->timestamps();
        });
        Schema::create('premium_access', function (Blueprint $t) {
            $t->foreignId('user_id')->primary()->constrained();
            $t->dateTime('starts_at');
            $t->dateTime('expires_at');
        });
        Schema::create('access_grants', function (Blueprint $t) {
            $t->foreignUuid('order_id')->primary()->constrained('payment_orders');
            $t->string('method');
            $t->string('statement_ref', 128);
            $t->unique(['method', 'statement_ref']);
            $t->dateTime('approved_at');
            $t->dateTime('period_start');
            $t->dateTime('period_end');
        });
        Schema::create('payment_events', function (Blueprint $t) {
            $t->id();
            $t->foreignUuid('order_id')->constrained('payment_orders');
            $t->foreignId('actor_id')->constrained('users');
            $t->string('previous')->nullable();
            $t->string('status');
            $t->text('reason')->nullable();
            $t->timestamp('created_at');
        });
    }

    public function down(): void
    {
        foreach (['payment_events', 'access_grants', 'premium_access', 'payment_orders'] as $table) {
            Schema::dropIfExists($table);
        }
        Schema::table('users', fn (Blueprint $t) => $t->dropColumn(['payment_admin', 'suspended']));
    }
};
