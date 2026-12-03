<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Generated values keep both old writers and new filters on one source of truth.
        Schema::table('users', function (Blueprint $t) {
            $t->string('role', 8)->virtualAs("CASE WHEN is_owner THEN 'owner' WHEN payment_admin THEN 'admin' ELSE 'user' END");
            $t->string('account_status', 12)->virtualAs("CASE WHEN suspended THEN 'suspended' ELSE 'active' END");
            $t->boolean('must_change_password')->default(false);
        });
        Schema::table('payment_orders', function (Blueprint $t) {
            $t->unsignedBigInteger('user_id')->nullable()->change();
            $t->uuid('retained_subject')->nullable()->index();
        });
        Schema::table('payment_events', function (Blueprint $t) {
            $t->unsignedBigInteger('actor_id')->nullable()->change();
            $t->uuid('retained_actor')->nullable();
        });
        Schema::table('access_grants', function (Blueprint $t) {
            $t->dateTime('revoked_at')->nullable();
        });
        Schema::table('owner_events', function (Blueprint $t) {
            $t->uuid('retained_actor')->nullable();
            $t->uuid('retained_target')->nullable();
        });
        Schema::create('account_actions', function (Blueprint $t) {
            $t->id();
            $t->unsignedBigInteger('actor_id')->nullable()->index();
            $t->unsignedBigInteger('target_id')->nullable()->index();
            $t->uuid('retained_actor')->nullable();
            $t->uuid('retained_target')->nullable();
            $t->string('action', 32);
            $t->text('reason');
            $t->json('changes');
            $t->dateTime('created_at');
        });
        Schema::create('compensation_grants', function (Blueprint $t) {
            $t->id();
            $t->unsignedBigInteger('user_id')->nullable()->index();
            $t->uuid('retained_subject')->nullable();
            $t->unsignedBigInteger('action_id')->unique();
            $t->uuid('request_key')->unique();
            $t->dateTime('starts_at');
            $t->dateTime('expires_at');
            $t->dateTime('revoked_at')->nullable();
        });
    }

    public function down(): void
    {
        throw new RuntimeException('Keep the financial history and additive schema. Restore a compatible, access-controlled application release.');
    }
};
