# Research & Design Decisions

---
**Purpose**: 技術設計の根拠となる調査結果とアーキテクチャ判断を記録する。

**Usage**:
- ディスカバリーフェーズでの調査活動と結果をログ化
- design.mdには詳細すぎる設計判断のトレードオフを文書化
- 将来の監査や再利用のための参照・証拠を提供
---

## Summary
- **Feature**: `dining-preview-map`
- **Discovery Scope**: New Feature（グリーンフィールド開発）
- **Key Findings**:
  1. Google Places API (New)はField Maskによるコスト最適化が必須。place_idを活用したPlace Details呼び出しが最もコスト効率が良い
  2. Supabase Auth + @supabase/ssrによるCookie-Based認証がNext.js App Routerで推奨。RLSによるパーソナルログの完全分離が可能
  3. センシティブデータ（不安度等）はSupabase Vaultによる暗号化とRLSの組み合わせで保護

---

## Research Log

### Google Maps Platform / Places API (New)

- **Context**: 店舗検索・詳細表示に必要なAPIの選定と利用方針の確立
- **Sources Consulted**:
  - [Places API Usage and Billing](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing)
  - [About the Places API (New)](https://developers.google.com/maps/documentation/places/web-service/op-overview)
  - [Place Data Fields](https://developers.google.com/maps/documentation/places/web-service/data-fields)
  - [Choose fields to return](https://developers.google.com/maps/documentation/places/web-service/choose-fields)
- **Findings**:
  - Places API (New)が現行版。旧Places APIはLegacyとなり新規有効化不可
  - 5つの主要エンドポイント: Place Details, Place Photos, Nearby Search, Text Search, Autocomplete
  - Field Maskで取得フィールドを指定。SKUティアは Essentials < Pro < Enterprise の順で課金
  - Essentials SKU: addressComponents, formattedAddress, location, types, viewport
  - Pro SKU: displayName, businessStatus, primaryType, googleMapsUri
  - Enterprise SKU: rating, reviews, websiteUri（本アプリでは星評価非表示のため不使用）
  - place_idを保持していればPlace Detailsが最も安価（検索APIより低コスト）
  - Autocompleteはセッショントークンで課金最適化可能（最初の12リクエスト後は追加課金なし）
  - 2025年3月から新料金体系：カテゴリ別の無料クエリ制限
- **Implications**:
  - DBにはplace_idのみ保存、店舗名等のGoogle由来情報は表示時に取得
  - Field Maskを厳密に指定してEssentials/Pro SKUのみ使用（Enterprise SKU不使用）
  - Autocomplete使用時はセッショントークン必須
  - 短期キャッシュ（Redis/メモリ）でAPI呼び出し削減

### Supabase Auth / Next.js App Router統合

- **Context**: 認証システムの選定とNext.js 15との統合方針
- **Sources Consulted**:
  - [Setting up Server-Side Auth for Next.js](https://supabase.com/docs/guides/auth/server-side/nextjs)
  - [Supabase Auth with the Next.js App Router](https://supabase.com/docs/guides/auth/auth-helpers/nextjs)
  - [Vercel Supabase Template](https://vercel.com/templates/next.js/supabase)
- **Findings**:
  - 必要パッケージ: `@supabase/supabase-js`, `@supabase/ssr`
  - 2種類のクライアント必要: Browser Client（Client Components用）、Server Client（Server Components/Actions/Route Handlers用）
  - Cookie-Based認証が2025年のベストプラクティス（HTTP-only、サーバーサイドCookies）
  - Middleware経由でのセッション管理：`supabase.auth.getClaims()`でトークン検証・リフレッシュ
  - CVE-2025-29927対応：Next.js 15.2.3+へのアップグレード必須
  - Google OAuth対応：Supabase DashboardでGoogle OAuth設定、callback URL設定
  - 重要：サーバーコードでは`getSession()`ではなく`getClaims()`を使用
- **Implications**:
  - lib/supabase/client.ts（ブラウザ用）とlib/supabase/server.ts（サーバー用）を分離
  - middleware.tsでセッション管理、静的アセットは除外
  - Next.js 15.2.3以上を使用

### Supabase RLS / センシティブデータ保護

- **Context**: パーソナルログ（不安度、体調等）の保護方針
- **Sources Consulted**:
  - [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
  - [RLS Performance and Best Practices](https://supabase.com/docs/guides/troubleshooting/rls-performance-and-best-practices-Z5Jjwv)
  - [Vault](https://supabase.com/docs/guides/database/vault)
  - [Securing your data](https://supabase.com/docs/guides/database/secure-data)
- **Findings**:
  - RLSは公開スキーマのテーブルで必須有効化
  - `auth.uid() = user_id`パターンでユーザー自身のデータのみアクセス可能
  - パフォーマンス最適化：user_idカラムにインデックス追加、`(select auth.uid())`でキャッシュ化
  - Vault：AES-256暗号化、暗号化キーはDB外に保存、libsodium使用のAuthenticated Encryption
  - データはat rest（AES-256）とin transit（TLS）で暗号化済み
  - service_roleキーは絶対にフロントエンドに露出させない
- **Implications**:
  - personal_logsテーブルはRLSで完全分離（`auth.uid() = user_id`）
  - 不安度・体調データはVault暗号化を検討（実装フェーズで判断）
  - 公開可能項目と非公開項目はテーブル設計で明確に分離

### @react-google-maps/api / Next.js統合

- **Context**: Google MapsのReactコンポーネント統合
- **Sources Consulted**:
  - [@react-google-maps/api - npm](https://www.npmjs.com/package/@react-google-maps/api)
  - [How to integrate Google Map API in Nextjs 15](https://medium.com/@kusalkalingainfo/how-to-integrate-google-map-in-nextjs-15-d86dc00e5766)
- **Findings**:
  - 最新版: v2.20.8
  - `useLoadScript`フックでスクリプト遅延読み込み
  - `"use client"`ディレクティブ必須（Next.jsデフォルトはServer Components）
  - libraries指定: `['places']`でPlaces APIも読み込み可能
  - APIキーは`.env.local`で管理、ドメイン制限を推奨
- **Implications**:
  - MapコンポーネントはClient Componentとして実装
  - GoogleMapProviderでAPIキーとライブラリを一元管理
  - 必要なAPIのみ有効化（Maps Javascript API, Places API）

---

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| Feature-Sliced Design | 機能単位でコード分割、各featureが独立 | 機能追加が容易、チーム並行開発可能 | 学習コスト、小規模では過剰 | 中規模以上で有効 |
| App Router Convention | Next.js標準のapp/ディレクトリ構造 | フレームワーク標準、学習リソース豊富 | 大規模化時に整理が必要 | 採用 |
| Layered Architecture | UI/Application/Domain/Infrastructure分離 | 責務明確、テスト容易 | 過剰抽象化のリスク | 部分採用 |

**選択**: App Router Convention + 機能ベースのディレクトリ構造
- `app/`配下はNext.js標準に従う
- `features/`配下で機能単位のコンポーネント・フック・型を管理
- `lib/`で共通ユーティリティ（Supabaseクライアント等）

---

## Design Decisions

### Decision: 店舗情報の非永続化

- **Context**: Google Maps利用規約に準拠しつつ、パフォーマンスを確保する必要がある
- **Alternatives Considered**:
  1. Google由来情報をDBに永続保存 — 規約違反リスク
  2. 表示のたびにAPI呼び出し — コスト・レイテンシ増大
  3. 短期キャッシュ（TTL 24時間）— 規約準拠かつコスト最適化
- **Selected Approach**: 短期キャッシュ（TTL 24時間）
- **Rationale**: Google規約で「一時的なキャッシュ」は許容。place_idのみDB保存、店舗詳細はキャッシュ経由で取得
- **Trade-offs**: キャッシュミス時のレイテンシ増加 vs API呼び出しコスト削減
- **Follow-up**: キャッシュ戦略（Redis vs Next.js unstable_cache）を実装時に検証

### Decision: 公開/非公開の二層構造データモデル

- **Context**: パーソナルログを完全非公開としつつ、店舗情報は選択的に公開する
- **Alternatives Considered**:
  1. 単一テーブルにvisibilityカラム — RLS複雑化、誤公開リスク
  2. 投稿テーブルと非公開ログテーブルを分離 — 明確な分離、RLS単純化
  3. JSONカラムで公開/非公開を混在 — 柔軟だが型安全性低下
- **Selected Approach**: テーブル分離（store_profiles + visit_logs + personal_logs）
- **Rationale**:
  - personal_logsテーブルはRLSで完全分離、APIからも取得不可（自分以外）
  - store_profiles/visit_logsテーブルのis_publicフラグで公開制御
  - 公開時は共有可能項目のみコピー/参照
- **Trade-offs**: テーブル増加による複雑性 vs 安全性・明確性
- **Follow-up**: 公開切替時のデータ整合性保証の実装

### Decision: Field Maskによるコスト最適化

- **Context**: 小規模利用時のGoogle Maps APIコストを最小化
- **Alternatives Considered**:
  1. ワイルドカード(*)で全フィールド取得 — 開発容易だがコスト最大
  2. 必要最小限のフィールドのみ指定 — コスト最適化
- **Selected Approach**: 必要最小限のフィールド指定（Essentials/Pro SKUのみ）
- **Rationale**:
  - Essentials: location, formattedAddress, types（地図表示・カテゴリ判定）
  - Pro: displayName, businessStatus, primaryType（店舗名・営業状況）
  - Enterprise（rating, reviews）は使用しない（星評価非表示のコンセプトに合致）
- **Trade-offs**: 将来的な機能拡張時にField Mask変更が必要
- **Follow-up**: 実際の使用量を監視し、キャッシュ戦略を調整

---

## Risks & Mitigations

- **Risk 1: Google Maps API料金体系変更** — 2025年3月の新料金を継続監視、使用量アラート設定
- **Risk 2: センシティブデータ漏洩** — RLS必須化、Vault暗号化検討、定期的なセキュリティレビュー
- **Risk 3: Next.js脆弱性（CVE-2025-29927）** — 15.2.3以上を使用、セキュリティアドバイザリ監視
- **Risk 4: Autocompleteセッション管理ミスによる課金増** — セッショントークン実装の徹底テスト

---

## References

- [Google Maps Platform Pricing](https://developers.google.com/maps/billing-and-pricing/pricing) — 料金体系の公式ドキュメント
- [Places API (New) Overview](https://developers.google.com/maps/documentation/places/web-service/op-overview) — 新Places APIの概要
- [Supabase Auth for Next.js](https://supabase.com/docs/guides/auth/server-side/nextjs) — Server-Side Auth設定ガイド
- [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) — Row Level Security公式ドキュメント
- [Supabase Vault](https://supabase.com/docs/guides/database/vault) — 暗号化シークレット管理
- [@react-google-maps/api](https://www.npmjs.com/package/@react-google-maps/api) — React Google Mapsライブラリ
