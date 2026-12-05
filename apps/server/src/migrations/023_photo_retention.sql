-- Foto lama bisa dihapus otomatis (lihat pengaturan photo_retention) tanpa menghapus catatannya: absen tetap ada
-- tanpa selfie, bukti tutup kasir tetap tercatat (jenis, petugas, waktu) tanpa gambarnya.
alter table shift_proofs alter column image drop not null;
