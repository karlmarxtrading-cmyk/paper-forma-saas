<?php

namespace App\Services;

use Illuminate\Validation\ValidationException;

class SettlementIdentity
{
    /**
     * An application namespace for the credited account, independent of a method alias.
     * Displayed account strings, including their leading zeroes, remain unchanged.
     *
     * @return array<string, array<string, mixed>>
     */
    public function accounts(): array
    {
        $accounts = [];
        foreach (config('paperforma.methods', []) as $method) {
            $namespace = $method['settlement_account'] ?? null;
            if (! is_string($namespace) || $namespace === '') {
                continue;
            }

            $identity = array_intersect_key($method, array_flip(['bank', 'account', 'recipient', 'currency']));
            ksort($identity);
            if (isset($accounts[$namespace]) && $accounts[$namespace] !== $identity) {
                throw new \LogicException('A receiving-account namespace has inconsistent account configuration.');
            }
            $accounts[$namespace] = $identity;
        }

        return $accounts;
    }

    /** @param array<string, mixed> $snapshot */
    public function matchingAccount(array $snapshot): ?string
    {
        $identity = array_intersect_key($snapshot, array_flip(['bank', 'account', 'recipient', 'currency']));
        ksort($identity);
        $matches = array_filter($this->accounts(), fn ($account, $namespace) => $account === $identity
            && count($identity) === 4
            && (! isset($snapshot['settlement_account']) || $snapshot['settlement_account'] === $namespace),
            ARRAY_FILTER_USE_BOTH);

        return count($matches) === 1 ? array_key_first($matches) : null;
    }

    /** @param array<string, mixed> $snapshot */
    public function accountForSnapshot(array $snapshot): string
    {
        $account = $this->matchingAccount($snapshot);
        abort_if($account === null, 409, __('The receiving account or amount needs reconciliation. Request clarification instead.'));

        return $account;
    }

    public function reference(string $reference): string
    {
        // Only ASCII boundary whitespace is removed. Internal whitespace and case are
        // preserved; bank-specific case/punctuation equivalence is not assumed.
        $canonical = trim($reference, " \t\r\n\v\f");
        if ($canonical === '' || preg_match('/[\x00-\x1f\x7f]/', $canonical)) {
            throw ValidationException::withMessages([
                'statement_ref' => 'Salin referensi mutasi yang tidak kosong dan tanpa karakter kontrol.',
            ]);
        }

        return $canonical;
    }

    public function referenceHash(string $reference): string
    {
        return hash('sha256', $this->reference($reference));
    }

    /** @param array<string, mixed> $snapshot */
    public function premiumDays(array $snapshot): int
    {
        abort_unless(
            ($snapshot['plan'] ?? null) === 'paperforma-premium-370'
                && in_array($snapshot['version'] ?? null, [1, 2], true)
                && ($snapshot['days'] ?? null) === 370,
            409,
            'Snapshot durasi pesanan tidak sesuai paket yang didukung.',
        );

        return $snapshot['days'];
    }
}
