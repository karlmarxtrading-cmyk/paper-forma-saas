<?php

use App\Services\SettlementIdentity;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Nullable only for the bounded migration window. New approval code always
        // writes both values. Never silently discard or combine historical grants.
        if (! Schema::hasColumn('access_grants', 'settlement_account')) {
            Schema::table('access_grants', function (Blueprint $table) {
                $table->string('settlement_account', 96)->nullable();
                $table->char('statement_ref_hash', 64)->nullable();
                $table->unique(['settlement_account', 'statement_ref_hash'], 'access_grants_settlement_identity_unique');
            });
        }

        DB::transaction(function () {
            $settlements = app(SettlementIdentity::class);
            DB::table('access_grants')->orderBy('order_id')->chunkById(200, function ($grants) use ($settlements) {
                foreach ($grants as $grant) {
                    $snapshot = DB::table('payment_orders')->where('id', $grant->order_id)->value('snapshot');
                    try {
                        $account = $settlements->accountForSnapshot(json_decode($snapshot, true, 512, JSON_THROW_ON_ERROR));
                        $referenceHash = $settlements->referenceHash($grant->statement_ref);
                        DB::table('access_grants')->where('order_id', $grant->order_id)->update([
                            'settlement_account' => $account,
                            'statement_ref_hash' => $referenceHash,
                        ]);
                    } catch (Throwable $error) {
                        throw new RuntimeException(
                            'Settlement identity migration requires reconciliation for order '.$grant->order_id.'. No grants were removed.',
                            0,
                            $error,
                        );
                    }
                }
            }, 'order_id');
        });

        // The digest is byte-exact after documented whitespace handling; it does
        // not inherit a database collation's unapproved case-folding behavior.
        if (Schema::hasIndex('access_grants', 'access_grants_method_statement_ref_unique')) {
            Schema::table('access_grants', fn (Blueprint $table) => $table->dropUnique(['method', 'statement_ref']));
        }
    }

    public function down(): void
    {
        // Add the old constraint first. A collation collision must stop rollback,
        // rather than dropping the stronger identity constraint or financial data.
        Schema::table('access_grants', fn (Blueprint $table) => $table->unique(['method', 'statement_ref']));
        Schema::table('access_grants', function (Blueprint $table) {
            $table->dropUnique('access_grants_settlement_identity_unique');
            $table->dropColumn(['settlement_account', 'statement_ref_hash']);
        });
    }
};
