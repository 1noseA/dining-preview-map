# Design Document

## Overview

**Purpose**: 外食あんしんマップは、不安症・パニック症・外食不安などの当事者が外食の不確実性を下げるための下見・作戦共有マップを提供する。従来の星評価・味中心の口コミサービスとは異なり、「行けるかどうか」の判断材料（トイレ・混雑・音量・注文方法など）を体系的に蓄積・共有する。

**Users**: 不安症/パニック症の当事者、外食不安/会食恐怖を持つ人、少食・刺激に弱い人が主な対象。副次的に同行者・家族、静かな店を探す一般ユーザーも利用する。

**Impact**: 新規アプリケーションとしてゼロから構築。Google Maps/Places APIとSupabaseを活用し、店舗の「あんしん情報」を収集・共有するプラットフォームを実現する。

### Goals
- 外食における不確実性を下げる情報（トイレ・混雑・音量・注文方法等）の収集と共有
- パーソナルログの完全な非公開保護と、選択的な情報公開の両立
- 入力負荷を最小化し、継続利用を促進するUX
- 小規模利用時のAPIコスト最適化

### Non-Goals
- 味やコスパの評価・ランキング機能
- 星評価による店舗の優劣付け
- 既存口コミサービスの代替
- リアルタイム混雑情報の提供（将来検討）

### MVP Scope

**MVP対象（必須）**:
- posts（投稿親テーブル）/ store_profiles / visit_logs / personal_logs（分離）
- 公開/非公開のプレビュー
- PlaceCache（費用と速度に直結）
- マップ表示 + 店舗検索
- ユーザー認証（Google OAuth）
- マイページ（自分の投稿一覧）
- お気に入り/行きたい

**MVP対象外（後回し）**:
| 機能 | 理由 |
|------|------|
| follows | 重いわりに価値が伝わりにくい |
| badges | ゲーミフィケーション過多 |
| profile attributes (gender/age/person_type) | 当事者向けで心理的障壁が高い |
| ポイント計算の質ボーナス | 単純に投稿数カウントで十分 |

**設計から除外（将来検討）**:
| 機能 | 理由 | 備考 |
|------|------|------|
| reactions（ありがとうリアクション） | ゲーミフィケーション過多、RLS複雑化 | 要件9.4参照。将来実装時は`posts`テーブル経由で統一的に実装 |
| 投稿保存（ブックマーク）機能 | MVPスコープ外 | 他ユーザーの公開投稿を保存する機能。`saved_posts`テーブルで`post_id`を参照 |

**MVP判断基準**: 「90秒デモで価値が伝わるか」「店に行ける材料の共有がコアか」

---

## Architecture

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    subgraph Client
        Browser[Browser Client]
    end

    subgraph NextJS[Next.js App Router]
        Pages[Pages and Layouts]
        ServerComponents[Server Components]
        ClientComponents[Client Components]
        ServerActions[Server Actions]
        Middleware[Auth Middleware]
    end

    subgraph External
        GoogleMapsJS[Google Maps JavaScript API]
        GooglePlaces[Google Places API New]
    end

    subgraph Supabase
        SupabaseAuth[Supabase Auth]
        SupabaseDB[PostgreSQL with RLS]
    end

    subgraph Cache
        PlaceCache[Place Details Cache]
    end

    Browser --> Pages
    Pages --> ServerComponents
    Pages --> ClientComponents
    ClientComponents --> ServerActions
    ServerActions --> SupabaseDB
    Middleware --> SupabaseAuth
    ClientComponents -.->|地図表示のみ| GoogleMapsJS
    ServerActions --> GooglePlaces
    ServerActions --> PlaceCache
    PlaceCache --> GooglePlaces
```

**Architecture Integration**:
- **Selected pattern**: Next.js App Router + Feature-based Directory Structure。Server ComponentsとClient Componentsを適切に分離し、認証はMiddlewareで一元管理
- **Domain/feature boundaries**: 認証(auth)、マップ(map)、店舗(place)、店舗プロファイル(store-profile)、来店ログ(visit-log)、集計(aggregation)、ユーザー(user)の7ドメインに分離
- **Existing patterns preserved**: N/A（新規開発）
- **New components rationale**:
  - PlaceCache: Google API呼び出し最適化とコスト削減
  - RLS: パーソナルログの完全分離
- **Steering compliance**: センシティブデータの安全設計、入力負荷最小化UI
- **Google API呼び出し方針**:
  - Maps JavaScript API: クライアント側で地図表示（HTTPリファラー制限必須）
  - Places API (New): **全面サーバ経由**（Autocomplete, Place Details）。APIキーをクライアントに露出させない

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | Next.js 15.2.3+ / React 19 | App Router、SSR/RSC、ルーティング | CVE-2025-29927対応のため15.2.3以上必須 |
| UI Library | Tailwind CSS 4 / shadcn/ui | スタイリング、UIコンポーネント | 入力負荷最小化UI実現 |
| Maps | @react-google-maps/api 2.20+ | Google Maps表示、Places Autocomplete | Client Component必須 |
| Auth | Supabase Auth + @supabase/ssr | OAuth(Google)、Email認証、セッション管理 | Cookie-based認証 |
| Database | Supabase PostgreSQL | ユーザーデータ、投稿、あんしん情報 | RLSで行レベルセキュリティ |
| Storage | Supabase Storage | 将来の画像アップロード対応 | 初期リリースでは未使用 |
| Cache | Next.js unstable_cache / Redis | Google Places APIレスポンスキャッシュ | TTL 24時間 |
| Language | TypeScript 5.x | 型安全性 | `any`使用禁止 |

---

## System Flows

### 認証フロー

```mermaid
sequenceDiagram
    participant User
    participant Browser
    participant Middleware
    participant SupabaseAuth
    participant App

    User->>Browser: ログインページアクセス
    Browser->>Middleware: リクエスト
    Middleware->>SupabaseAuth: セッション確認(getClaims)
    alt 未認証
        SupabaseAuth-->>Middleware: null
        Middleware-->>Browser: ログインページ表示
        User->>Browser: Google OAuth or Email選択
        Browser->>SupabaseAuth: 認証リクエスト
        SupabaseAuth-->>Browser: Cookie設定 + リダイレクト
    else 認証済み
        SupabaseAuth-->>Middleware: Claims
        Middleware-->>App: 認証済みリクエスト転送
    end
```

### 店舗プロファイル投稿フロー

> **Note**: Google Places APIは全面サーバ経由。クライアントにAPIキーを露出させない。

```mermaid
sequenceDiagram
    participant User
    participant StoreProfileForm
    participant PlaceSearchUI
    participant Server as Server Actions
    participant GooglePlaces as Google Places API
    participant Database

    User->>StoreProfileForm: 投稿作成開始
    StoreProfileForm->>StoreProfileForm: アカウント公開設定を確認

    alt アカウント非公開
        StoreProfileForm->>StoreProfileForm: 注意文表示「自分のみ閲覧可能」
        StoreProfileForm->>StoreProfileForm: 公開/非公開選択を非表示
    end

    User->>PlaceSearchUI: 店舗検索入力
    PlaceSearchUI->>Server: searchPlaces(query, sessionToken)
    Server->>GooglePlaces: Autocomplete(session token)
    GooglePlaces-->>Server: 候補リスト
    Server-->>PlaceSearchUI: 候補リスト
    User->>PlaceSearchUI: 店舗選択
    PlaceSearchUI->>Server: getPlaceDetails(place_id)
    Server->>GooglePlaces: Place Details(place_id)
    GooglePlaces-->>Server: 店舗情報
    Server-->>PlaceSearchUI: place_id + displayName
    PlaceSearchUI-->>StoreProfileForm: place_id + displayName

    User->>StoreProfileForm: あんしん情報入力

    alt アカウント公開
        User->>StoreProfileForm: 公開/非公開選択(必須)
        alt 公開選択
            StoreProfileForm->>StoreProfileForm: 公開項目プレビュー表示
            User->>StoreProfileForm: 確認
        end
    end

    User->>StoreProfileForm: 保存
    StoreProfileForm->>Server: createStoreProfile(data)
    Server->>Database: store_profiles INSERT
    Database-->>Server: 成功
    Server-->>StoreProfileForm: 完了
```

### 来店ログ投稿フロー

```mermaid
sequenceDiagram
    participant User
    participant VisitLogForm
    participant PlaceSearchUI
    participant Server as Server Actions
    participant GooglePlaces as Google Places API
    participant Database

    User->>VisitLogForm: 投稿作成開始
    VisitLogForm->>VisitLogForm: アカウント公開設定を確認

    alt アカウント非公開
        VisitLogForm->>VisitLogForm: 注意文表示「自分のみ閲覧可能」
        VisitLogForm->>VisitLogForm: 公開/非公開選択を非表示
    end

    User->>PlaceSearchUI: 店舗検索入力
    PlaceSearchUI->>Server: searchPlaces(query, sessionToken)
    Server->>GooglePlaces: Autocomplete(session token)
    GooglePlaces-->>Server: 候補リスト
    Server-->>PlaceSearchUI: 候補リスト
    User->>PlaceSearchUI: 店舗選択
    PlaceSearchUI->>Server: getPlaceDetails(place_id)
    Server->>GooglePlaces: Place Details(place_id)
    GooglePlaces-->>Server: 店舗情報
    Server-->>PlaceSearchUI: place_id + displayName
    PlaceSearchUI-->>VisitLogForm: place_id + displayName

    User->>VisitLogForm: 来店情報入力

    alt アカウント公開
        User->>VisitLogForm: 公開/非公開選択(必須)
        alt 公開選択
            VisitLogForm->>VisitLogForm: 公開項目プレビュー表示
            User->>VisitLogForm: 確認
        end
    end

    User->>VisitLogForm: 保存
    VisitLogForm->>Server: createVisitLog(data)
    Server->>Database: visit_logs INSERT
    alt パーソナルログあり
        Server->>Database: personal_logs INSERT
    end
    Database-->>Server: 成功
    Server-->>VisitLogForm: 完了
```

### アカウント公開設定変更フロー

```mermaid
sequenceDiagram
    participant User
    participant ProfileSettings
    participant ConfirmDialog
    participant ServerAction
    participant Database

    User->>ProfileSettings: アカウント設定画面を開く

    alt 現在「公開」→「非公開」に変更
        User->>ProfileSettings: 非公開を選択
        ProfileSettings->>ConfirmDialog: 確認ダイアログ表示
        Note over ConfirmDialog: 「アカウントを非公開にすると、<br/>これまでに公開した投稿も<br/>他のユーザーから見えなくなります。<br/>非公開にしますか？」
        alt キャンセル
            ConfirmDialog-->>ProfileSettings: キャンセル
            ProfileSettings->>ProfileSettings: 設定を元に戻す
        else 確認
            ConfirmDialog-->>ProfileSettings: 確認
            ProfileSettings->>ServerAction: updateAccountVisibility('PRIVATE')
            ServerAction->>Database: user_profiles UPDATE
            Database-->>ServerAction: 成功
            ServerAction-->>ProfileSettings: 完了
            ProfileSettings->>ProfileSettings: UI更新（非公開状態）
        end
    else 現在「非公開」→「公開」に変更
        User->>ProfileSettings: 公開を選択
        ProfileSettings->>ServerAction: updateAccountVisibility('PUBLIC')
        ServerAction->>Database: user_profiles UPDATE
        Database-->>ServerAction: 成功
        ServerAction-->>ProfileSettings: 完了
        ProfileSettings->>ProfileSettings: UI更新（公開状態）
        Note over ProfileSettings: 以前 is_public=true の<br/>投稿が再び他ユーザーに表示される
    end
```

### 店舗詳細表示フロー

```mermaid
sequenceDiagram
    participant User
    participant PlaceDetailPage
    participant Server as Server Actions
    participant PlaceCache
    participant GooglePlaces as Google Places API
    participant Database

    User->>PlaceDetailPage: 店舗詳細画面アクセス
    PlaceDetailPage->>Server: getPlaceDetails(place_id)
    Server->>PlaceCache: キャッシュ確認

    alt キャッシュヒット
        PlaceCache-->>Server: キャッシュデータ
    else キャッシュミス
        Server->>GooglePlaces: Place Details(field mask)
        GooglePlaces-->>Server: 店舗情報
        Server->>PlaceCache: キャッシュ保存(TTL 24h)
    end

    Server-->>PlaceDetailPage: 店舗情報
    PlaceDetailPage->>Server: getPlaceAnsinSummary(place_id)
    Server->>Database: あんしん情報取得(is_visible_to_public)
    Database-->>Server: 投稿データ
    Server->>Server: サマリー計算(平均, 件数, 分布)
    Server-->>PlaceDetailPage: 集計結果
    PlaceDetailPage-->>User: 店舗詳細表示
```

---

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1-1.5 | ユーザー認証（OAuth/Email） | AuthProvider, LoginPage, Middleware | SupabaseAuthService | 認証フロー |
| 2.1-2.6 | 店舗検索・マップ表示 | MapView, PlaceMarker, SearchBar | GoogleMapsService, PlaceSearchService | - |
| 3.1-3.7 | 店舗詳細画面 | PlaceDetailPage, AnsinInfoPanel, VisitLogList | PlaceService, AggregationService | 店舗詳細表示フロー |
| 4.1-4.7 | 店舗プロファイル投稿 | StoreProfileForm, PlaceAutocomplete | StoreProfileService, PlaceSearchService | 投稿作成フロー |
| 5.1-5.5 | 来店ログ投稿 | VisitLogForm, PlaceAutocomplete | VisitLogService, PersonalLogService | 投稿作成フロー |
| 6.1-6.6 | 公開・非公開設定 | VisibilitySelector, PublicPreview | StoreProfileService, VisitLogService | 投稿作成フロー |
| 7.1-7.7 | マイページ | MyPage, StoreProfileList, VisitLogList, BookmarkList | UserService, StoreProfileService, VisitLogService | - |
| 8.1-8.5 | プロフィール設定 | ProfileSettings, ConcernPointsSelector | UserProfileService | - |
| 9.1-9.5 | ポイント・貢献度 | PointDisplay, BadgeList | PointService | - |
| 10.1-10.6 | 非機能要件 | PlaceCache, RLS Policies | CacheService | - |

---

## Components and Interfaces

### Component Summary

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| AuthProvider | Auth/Provider | Supabase Auth状態管理 | 1.1-1.5 | SupabaseClient (P0) | State |
| LoginPage | Auth/UI | ログイン画面 | 1.1-1.4 | AuthProvider (P0) | - |
| Middleware | Auth/Infra | セッション検証・リフレッシュ | 1.1, 1.5 | SupabaseSSR (P0) | - |
| MapView | Map/UI | Google Maps表示 | 2.1, 2.4-2.6 | GoogleMapsAPI (P0) | - |
| SearchBar | Map/UI | エリア・カテゴリ検索 | 2.2, 2.3 | PlaceSearchService (P0) | - |
| PlaceMarker | Map/UI | 店舗マーカー表示 | 2.4, 2.6 | MapView (P0) | - |
| PlaceDetailPage | Place/UI | 店舗詳細画面 | 3.1-3.7 | PlaceService (P0), AggregationService (P0) | - |
| AnsinInfoPanel | Place/UI | あんしん情報サマリー表示 | 3.2, 3.3, 3.7 | AggregationService (P1) | - |
| StoreProfileForm | StoreProfile/UI | 店舗プロファイル入力フォーム | 4.1-4.7 | StoreProfileService (P0), PlaceSearchService (P0) | - |
| VisitLogForm | VisitLog/UI | 来店ログ入力フォーム | 5.1-5.5 | VisitLogService (P0), PersonalLogService (P0) | - |
| VisibilitySelector | Common/UI | 公開/非公開選択 | 6.1-6.6 | - | - |
| PublicPreview | Common/UI | 公開項目プレビュー | 6.3, 6.5 | - | - |
| MyPage | User/UI | マイページ | 7.1-7.7 | UserService (P0), StoreProfileService (P0), VisitLogService (P0) | - |
| ProfileSettings | User/UI | プロフィール設定 | 8.1-8.5 | UserProfileService (P0) | - |
| PlaceSearchService | Place/Service | Google Places検索 | 2.2, 4.1, 5.1 | GooglePlacesAPI (P0), PlaceCache (P1) | Service |
| PlaceService | Place/Service | 店舗詳細取得 | 3.1, 3.6 | GooglePlacesAPI (P0), PlaceCache (P0) | Service |
| StoreProfileService | StoreProfile/Service | 店舗プロファイルCRUD | 4.1-4.7, 6.1-6.6 | SupabaseDB (P0) | Server Actions |
| VisitLogService | VisitLog/Service | 来店ログCRUD | 5.1-5.5, 6.1-6.6 | SupabaseDB (P0) | Server Actions |
| AggregationService | Aggregation/Service | 投稿集計 | 3.2-3.4 | SupabaseDB (P0) | Service |
| PersonalLogService | VisitLog/Service | パーソナルログ管理 | 5.3, 6.6 | SupabaseDB (P0) | Service |
| UserService | User/Service | ユーザー情報管理 | 7.3-7.6 | SupabaseDB (P0) | Service |
| UserProfileService | User/Service | プロフィール管理 | 8.1-8.5 | SupabaseDB (P0) | Service |
| PointService | Gamification/Service | ポイント計算・付与 | 9.1-9.5 | SupabaseDB (P0) | Service |
| PlaceCache | Infra/Cache | Places APIキャッシュ | 10.4, 10.5 | Redis or unstable_cache (P0) | Service |

---

### Auth Domain

#### AuthProvider

| Field | Detail |
|-------|--------|
| Intent | Supabase Authの状態管理とセッション提供 |
| Requirements | 1.1, 1.2, 1.3, 1.4, 1.5 |

**Responsibilities & Constraints**
- ブラウザクライアントでのAuth状態管理
- セッション変更時のUIリフレッシュ
- ログイン/ログアウト状態の提供

**Dependencies**
- External: @supabase/ssr createBrowserClient — Auth状態管理 (P0)

**Contracts**: State [x]

##### State Management
```typescript
interface AuthState {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
}

interface User {
  id: string;
  email: string;
  createdAt: string;
}
```

**Implementation Notes**
- Client Componentとして実装（"use client"必須）
- onAuthStateChangeでセッション変更を監視
- 初期ロード時はisLoading: trueでスケルトン表示

---

#### Middleware

| Field | Detail |
|-------|--------|
| Intent | リクエスト時のセッション検証とトークンリフレッシュ |
| Requirements | 1.1, 1.5 |

**Responsibilities & Constraints**
- すべてのリクエストでセッション検証
- 期限切れトークンの自動リフレッシュ
- 保護ルートへの未認証アクセス時のリダイレクト

**Dependencies**
- External: @supabase/ssr createServerClient — Server側Auth (P0)

**Implementation Notes**
- `supabase.auth.getClaims()`使用（getSession()は不可）
- 静的アセット（_next/static, favicon等）はmatcher除外
- Cookie操作でトークンリフレッシュ

---

### Place Domain

#### PlaceSearchService

| Field | Detail |
|-------|--------|
| Intent | Google Places APIを用いた店舗検索 |
| Requirements | 2.2, 4.1, 5.1 |

**Responsibilities & Constraints**
- Autocomplete APIでの店舗検索
- セッショントークン管理による課金最適化
- place_idの取得と返却

**Dependencies**
- External: Google Places API (New) — Autocomplete, Text Search (P0)
- Outbound: PlaceCache — キャッシュ確認 (P1)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface PlaceSearchService {
  searchPlaces(query: string, sessionToken: string): Promise<Result<PlaceAutocompleteResult[], PlaceSearchError>>;
  getPlaceDetails(placeId: string): Promise<Result<PlaceDetails, PlaceSearchError>>;
}

interface PlaceAutocompleteResult {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  types: string[];
}

interface PlaceDetails {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  location: { lat: number; lng: number };
  types: string[];
  businessStatus: 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY';
  googleMapsUri: string;
}

type PlaceSearchError =
  | { type: 'INVALID_REQUEST'; message: string }
  | { type: 'QUOTA_EXCEEDED'; message: string }
  | { type: 'NETWORK_ERROR'; message: string };
```

**Implementation Notes**
- Field Mask: `displayName,formattedAddress,location,types,businessStatus,googleMapsUri`（Pro SKU）
- rating, reviewsは取得しない（Enterprise SKU回避、星評価非表示）
- セッショントークンはAutocomplete開始時に生成、Place Details取得で終了

---

#### PlaceService

| Field | Detail |
|-------|--------|
| Intent | 店舗詳細情報の取得とキャッシュ管理 |
| Requirements | 3.1, 3.6 |

**Responsibilities & Constraints**
- place_idからの詳細情報取得
- キャッシュファースト戦略
- Google由来情報のDB非保存

**Dependencies**
- External: Google Places API (New) — Place Details (P0)
- Outbound: PlaceCache — キャッシュ読み書き (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface PlaceService {
  getPlaceDetails(placeId: string): Promise<Result<PlaceDetails, PlaceError>>;
  getPlacePhotos(placeId: string, maxPhotos: number): Promise<Result<PlacePhoto[], PlaceError>>;
}

interface PlacePhoto {
  photoUri: string;
  attribution: string;
  widthPx: number;
  heightPx: number;
}

type PlaceError =
  | { type: 'NOT_FOUND'; placeId: string }
  | { type: 'API_ERROR'; message: string }
  | { type: 'CACHE_ERROR'; message: string };
```

**Implementation Notes**
- キャッシュTTL: 24時間
- 写真取得時はattribution必須表示
- businessStatusがCLOSED_PERMANENTLYの場合はUIで明示

---

### StoreProfile Domain

#### StoreProfileService

| Field | Detail |
|-------|--------|
| Intent | 店舗プロファイルのCRUD操作 |
| Requirements | 4.1-4.7, 6.1-6.6 |

**Responsibilities & Constraints**
- 店舗プロファイルの作成・更新・削除
- 公開/非公開状態の管理
- 入力バリデーション（店舗選択必須、1項目以上入力必須）

**Dependencies**
- Inbound: StoreProfileForm — 投稿データ受信 (P0)
- Outbound: SupabaseDB — データ永続化 (P0)
- Outbound: PointService — ポイント計算 (P1)

**Contracts**: Server Actions [x]

##### Server Actions
```typescript
// app/actions/store-profile.ts
'use server'

async function createStoreProfile(data: CreateStoreProfileInput): Promise<Result<StoreProfile, StoreProfileError>>;
async function updateStoreProfile(id: string, data: UpdateStoreProfileInput): Promise<Result<StoreProfile, StoreProfileError>>;
async function updateStoreProfileVisibility(id: string, isPublic: boolean): Promise<Result<StoreProfile, StoreProfileError>>;
async function deleteStoreProfile(id: string): Promise<Result<void, StoreProfileError>>;
async function getStoreProfileById(id: string): Promise<Result<StoreProfile, StoreProfileError>>;
async function getMyStoreProfiles(pagination: Pagination): Promise<Result<PaginatedResult<StoreProfile>, StoreProfileError>>;
async function getStoreProfilesByPlaceId(placeId: string, pagination: Pagination): Promise<Result<PaginatedResult<StoreProfile>, StoreProfileError>>;

// 入力データ（共通属性はpostsテーブルに保存される）
interface CreateStoreProfileInput {
  // 共通属性（postsテーブル）
  placeId: string;
  placeDisplayName: string;  // ユーザーが選択した店名（スナップショット）
  isPublic: boolean;
  // 型固有属性（store_profilesテーブル）
  toilet?: ToiletInfo;
  space?: SpaceInfo;
  takeout?: TakeoutInfo;
  ordering?: OrderingInfo;
  payment?: PaymentInfo;
  reservation?: ReservationInfo;
  stayCondition?: StayConditionInfo;
}

// 返却データ（postsとstore_profilesをJOIN）
interface StoreProfile {
  id: string;           // store_profiles.id
  postId: string;       // posts.id（親テーブルID）
  userId: string;       // posts.user_id
  placeId: string;      // posts.place_id
  placeDisplayName: string;
  isPublic: boolean;
  toilet?: ToiletInfo;
  space?: SpaceInfo;
  // ... 他の型固有属性
  createdAt: string;    // posts.created_at
  updatedAt: string;    // posts.updated_at
}

type StoreProfileError =
  | { type: 'VALIDATION_ERROR'; field: string; message: string }
  | { type: 'NOT_FOUND'; id: string }
  | { type: 'UNAUTHORIZED'; message: string }
  | { type: 'DATABASE_ERROR'; message: string };
```

**Implementation Notes**
- Server Actionsとして実装（API Routes不使用）
- クライアントから直接呼び出し、型安全
- バリデーション: placeId必須 + 少なくとも1項目入力
- 公開選択は必須（未選択での保存不可）
- **トランザクション**: `createStoreProfile`は`posts`と`store_profiles`への挿入を1トランザクションで実行

**アカウント非公開時のフォーム動作**
- アカウントが非公開（`accountVisibility: 'PRIVATE'`）の場合:
  - 投稿フォームの公開/非公開選択（VisibilitySelector）を非表示にする
  - `is_public: false`で自動的に保存（ユーザーへの選択肢を表示しない）
  - フォーム上部に注意文を表示: 「アカウントが非公開のため、この投稿は自分のみ閲覧可能です」
- アカウントが公開に戻された場合、以前の投稿の`is_public`フラグに基づいて公開状態が復元される

---

### VisitLog Domain

#### VisitLogService

| Field | Detail |
|-------|--------|
| Intent | 来店ログのCRUD操作 |
| Requirements | 5.1-5.5, 6.1-6.6 |

**Responsibilities & Constraints**
- 来店ログの作成・更新・削除
- 公開/非公開状態の管理
- パーソナルログの連携保存
- 入力バリデーション（店舗選択必須、1項目以上入力必須）

**Dependencies**
- Inbound: VisitLogForm — 投稿データ受信 (P0)
- Outbound: SupabaseDB — データ永続化 (P0)
- Outbound: PersonalLogService — パーソナルログ分離保存 (P0)
- Outbound: PointService — ポイント計算 (P1)

**Contracts**: Server Actions [x]

##### Server Actions
```typescript
// app/actions/visit-log.ts
'use server'

async function createVisitLog(data: CreateVisitLogInput): Promise<Result<VisitLog, VisitLogError>>;
async function updateVisitLog(id: string, data: UpdateVisitLogInput): Promise<Result<VisitLog, VisitLogError>>;
async function updateVisitLogVisibility(id: string, isPublic: boolean): Promise<Result<VisitLog, VisitLogError>>;
async function deleteVisitLog(id: string): Promise<Result<void, VisitLogError>>;
async function getVisitLogById(id: string): Promise<Result<VisitLog, VisitLogError>>;
async function getMyVisitLogs(pagination: Pagination): Promise<Result<PaginatedResult<VisitLog>, VisitLogError>>;
async function getVisitLogsByPlaceId(placeId: string, pagination: Pagination): Promise<Result<PaginatedResult<VisitLog>, VisitLogError>>;

// 入力データ（共通属性はpostsテーブルに保存される）
interface CreateVisitLogInput {
  // 共通属性（postsテーブル）
  placeId: string;
  placeDisplayName: string;  // ユーザーが選択した店名（スナップショット）
  isPublic: boolean;
  // 型固有属性（visit_logsテーブル）
  visitDate?: string;
  dayOfWeek?: DayOfWeek;
  timeSlot?: TimeSlot;
  crowdedness?: Rating1To5;
  waitTimeSeating?: WaitTimeMinutes;
  waitTimeServing?: WaitTimeMinutes;
  portionSize?: Rating1To5;
  // パーソナルログ（常に非公開、personal_logsテーブル）
  anxietyBefore?: Rating1To10;
  anxietyAfter?: Rating1To10;
  personalMemo?: string;
}

// 返却データ（postsとvisit_logsをJOIN）
interface VisitLog {
  id: string;           // visit_logs.id
  postId: string;       // posts.id（親テーブルID）
  userId: string;       // posts.user_id
  placeId: string;      // posts.place_id
  placeDisplayName: string;
  isPublic: boolean;
  visitDate?: string;
  dayOfWeek?: DayOfWeek;
  timeSlot?: TimeSlot;
  crowdedness?: Rating1To5;
  waitTimeSeating?: WaitTimeMinutes;
  waitTimeServing?: WaitTimeMinutes;
  portionSize?: Rating1To5;
  createdAt: string;    // posts.created_at
  updatedAt: string;    // posts.updated_at
}

type Rating1To5 = 1 | 2 | 3 | 4 | 5;
type Rating1To10 = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
type DayOfWeek = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';
type TimeSlot = 'MORNING' | 'LUNCH' | 'AFTERNOON' | 'DINNER' | 'NIGHT';
type WaitTimeMinutes = '0' | '5' | '10' | '15' | '30' | '45' | '60' | '60+';

type VisitLogError =
  | { type: 'VALIDATION_ERROR'; field: string; message: string }
  | { type: 'NOT_FOUND'; id: string }
  | { type: 'UNAUTHORIZED'; message: string }
  | { type: 'DATABASE_ERROR'; message: string };
```

**Implementation Notes**
- Server Actionsとして実装（API Routes不使用）
- クライアントから直接呼び出し、型安全
- バリデーション: placeId必須 + 少なくとも1項目入力
- 公開選択は必須（未選択での保存不可）
- パーソナルログ項目がある場合はPersonalLogServiceに連携保存
- **トランザクション**: `createVisitLog`は`posts`、`visit_logs`、`personal_logs`への挿入を1トランザクションで実行

**アカウント非公開時のフォーム動作**
- アカウントが非公開（`accountVisibility: 'PRIVATE'`）の場合:
  - 投稿フォームの公開/非公開選択（VisibilitySelector）を非表示にする
  - `is_public: false`で自動的に保存（ユーザーへの選択肢を表示しない）
  - フォーム上部に注意文を表示: 「アカウントが非公開のため、この投稿は自分のみ閲覧可能です」
- アカウントが公開に戻された場合、以前の投稿の`is_public`フラグに基づいて公開状態が復元される

---

### Aggregation Domain

#### AggregationService

| Field | Detail |
|-------|--------|
| Intent | 店舗に対する投稿の集計・サマリー計算 |
| Requirements | 3.2, 3.3, 3.4 |

**Responsibilities & Constraints**
- 店舗プロファイル・来店ログからの平均値・件数・分布計算
- 時間帯別・曜日別の混雑傾向集計
- 公開投稿のみを対象とした集計

**Dependencies**
- Inbound: PlaceDetailPage — 集計リクエスト (P0)
- Outbound: SupabaseDB — 集計クエリ実行 (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface AggregationService {
  getPlaceAnsinSummary(placeId: string): Promise<Result<AnsinSummary, AggregationError>>;
  getCrowdednessTrend(placeId: string): Promise<Result<CrowdednessTrend, AggregationError>>;
  getVisitLogs(placeId: string, pagination: Pagination): Promise<Result<PaginatedResult<PublicVisitLog>, AggregationError>>;
}

interface AnsinSummary {
  placeId: string;
  storeProfileCount: number;
  visitLogCount: number;
  toilet?: {
    hasToilet: TriStateCount;
    accessibility: RatingDistribution;
    cleanliness: RatingDistribution;
  };
  space?: {
    seatDistance: RatingDistribution;
    noiseLevel: RatingDistribution;
  };
  ordering?: {
    methods: OrderingMethodCount;
  };
  payment?: {
    timing: PaymentTimingCount;
    hasSelfCheckout: TriStateCount;
    cashOnly: TriStateCount;
  };
  // ... 他の項目
}

interface RatingDistribution {
  average: number;
  count: number;
  distribution: Record<Rating1To5, number>;
}

interface TriStateCount {
  yes: number;
  no: number;
  unknown: number;
}

interface CrowdednessTrend {
  byTimeSlot: Record<TimeSlot, RatingDistribution>;
  byDayOfWeek: Record<DayOfWeek, RatingDistribution>;
}
```

**Implementation Notes**
- PostgreSQL集計関数を活用（AVG, COUNT, GROUP BY）
- マテリアライズドビューで集計結果をキャッシュ検討（実装フェーズで判断）
- 星評価・ランキングは計算・表示しない

---

#### PersonalLogService

| Field | Detail |
|-------|--------|
| Intent | パーソナルログ（常に非公開）の管理 |
| Requirements | 5.3, 6.6 |

**Responsibilities & Constraints**
- 不安度Before/After、体調メモの保存
- RLSによる完全な分離（自分以外アクセス不可）
- 暗号化検討（Vault使用）

**Dependencies**
- Inbound: VisitLogService — パーソナルログデータ受信 (P0)
- Outbound: SupabaseDB — データ永続化 (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface PersonalLogService {
  createPersonalLog(visitLogId: string, data: PersonalLogInput): Promise<Result<PersonalLog, PersonalLogError>>;
  getPersonalLog(visitLogId: string): Promise<Result<PersonalLog | null, PersonalLogError>>;
  updatePersonalLog(visitLogId: string, data: PersonalLogInput): Promise<Result<PersonalLog, PersonalLogError>>;
}

interface PersonalLogInput {
  anxietyBefore?: Rating1To10;
  anxietyAfter?: Rating1To10;
  personalMemo?: string;
  conditionNotes?: string;
}

interface PersonalLog {
  id: string;
  visitLogId: string;
  userId: string;
  anxietyBefore: Rating1To10 | null;
  anxietyAfter: Rating1To10 | null;
  personalMemo: string | null;
  conditionNotes: string | null;
  createdAt: string;
  updatedAt: string;
}
```

**Implementation Notes**
- personal_logsテーブルはRLSで`auth.uid() = user_id`のみ許可
- APIからは自分のログのみ取得可能
- 将来的にVault暗号化を検討

---

### User Domain

#### UserService

| Field | Detail |
|-------|--------|
| Intent | ユーザー関連機能（お気に入り、行きたい、フォロー）の管理 |
| Requirements | 7.3-7.6 |

**Responsibilities & Constraints**
- お気に入り店舗の追加・削除・一覧取得
- 行きたい店舗の追加・削除・一覧取得
- フォロー・フォロワー数の取得（自分のみ閲覧可能）

**Dependencies**
- Outbound: SupabaseDB — データ永続化 (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface UserService {
  // お気に入り
  addFavorite(userId: string, placeId: string): Promise<Result<void, UserError>>;
  removeFavorite(userId: string, placeId: string): Promise<Result<void, UserError>>;
  getFavorites(userId: string, pagination: Pagination): Promise<Result<PaginatedResult<FavoritePlace>, UserError>>;
  // 行きたい
  addWantToGo(userId: string, placeId: string): Promise<Result<void, UserError>>;
  removeWantToGo(userId: string, placeId: string): Promise<Result<void, UserError>>;
  getWantToGoList(userId: string, pagination: Pagination): Promise<Result<PaginatedResult<WantToGoPlace>, UserError>>;
  // フォロー
  followUser(targetUserId: string): Promise<Result<void, UserError>>;
  unfollowUser(targetUserId: string): Promise<Result<void, UserError>>;
  getFollowCounts(): Promise<Result<FollowCounts, UserError>>;
}

interface FavoritePlace {
  placeId: string;
  addedAt: string;
}

interface WantToGoPlace {
  placeId: string;
  addedAt: string;
}

interface FollowCounts {
  followingCount: number;  // 自分がフォローしている数
  followerCount: number;   // 自分をフォローしている数
}
```

**Implementation Notes**
- `getFollowCounts()`は認証ユーザー自身のカウントのみ取得可能（RLSで保護）
- followsテーブルへのCOUNTクエリで集計（キャッシュ不要な小規模想定）

---

#### UserProfileService

| Field | Detail |
|-------|--------|
| Intent | ユーザープロフィール（気にするポイント、属性）の管理 |
| Requirements | 8.1-8.5 |

**Responsibilities & Constraints**
- 気にするポイントの設定・更新
- 属性情報の設定・更新
- 属性情報のデフォルト非表示

**Dependencies**
- Outbound: SupabaseDB — データ永続化 (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface UserProfileService {
  getProfile(userId: string): Promise<Result<UserProfile, ProfileError>>;
  getPublicProfile(userId: string): Promise<Result<PublicUserProfile | null, ProfileError>>;
  updateDisplayName(userId: string, displayName: string): Promise<Result<UserProfile, ProfileError>>;
  updateAvatar(userId: string, avatarUrl: string): Promise<Result<UserProfile, ProfileError>>;
  updateAccountVisibility(userId: string, visibility: AccountVisibility): Promise<Result<UserProfile, ProfileError>>;
  updateConcernPoints(userId: string, points: ConcernPoint[]): Promise<Result<UserProfile, ProfileError>>;
  updateAttributes(userId: string, attrs: UserAttributes): Promise<Result<UserProfile, ProfileError>>;
}

// 他ユーザーの公開プロフィール（MVP: 表示名とアバターのみ）
// アカウント非公開の場合はnullが返る
interface PublicUserProfile {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
}

interface UserProfile {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  accountVisibility: AccountVisibility;
  points: number;
  concernPoints: ConcernPoint[];
  attributes: UserAttributes;
  createdAt: string;
  updatedAt: string;
}

type AccountVisibility = 'PUBLIC' | 'PRIVATE';

type ConcernPoint = 'TOILET' | 'NOISE' | 'CROWDEDNESS' | 'STAFF_INTERACTION' | 'PORTION_SIZE' | 'ORDERING' | 'PAYMENT';

interface UserAttributes {
  personType: 'AFFECTED' | 'NOT_AFFECTED' | 'NO_ANSWER';
  isPersonTypePublic: boolean;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | 'NO_ANSWER';
  isGenderPublic: boolean;
  age: number | null;
  isAgePublic: boolean;
}
```

**Implementation Notes**
- `getPublicProfile()`は内部で`get_public_user_profile()`関数を呼び出す（アカウント非公開時はnull）
- `accountVisibility: 'PRIVATE'`の場合、公開投稿も他ユーザーには表示されない
- アバター画像はSupabase Storage（将来実装）またはGoogle OAuthのプロフィール画像URLを保存

**アカウント非公開設定時の動作**
- `updateAccountVisibility(userId, 'PRIVATE')`を呼び出す前に、UIで確認ダイアログを表示する:
  - 「アカウントを非公開にすると、これまでに公開した投稿も他のユーザーから見えなくなります。非公開にしますか？」
- 非公開状態でも投稿自体は`is_public`フラグを保持する（公開に戻した時に再公開可能）
- アカウント非公開時は投稿フォームの公開/非公開選択を非表示にする（自動的に非公開として扱う）

---

### Gamification Domain

#### PointService

| Field | Detail |
|-------|--------|
| Intent | ポイント計算と付与 |
| Requirements | 9.1-9.5 |

**Responsibilities & Constraints**
- 投稿保存時のポイント計算
- 記録の質に応じた加算
- 公開/非公開に関わらず基本ポイント付与

**Dependencies**
- Inbound: StoreProfileService, VisitLogService — 投稿データ受信 (P0)
- Outbound: SupabaseDB — ポイント保存 (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
type Contribution = StoreProfile | VisitLog;

interface PointService {
  calculateAndAwardPoints(userId: string, contribution: Contribution): Promise<Result<PointAward, PointError>>;
  getUserPoints(userId: string): Promise<Result<number, PointError>>;
  getUserBadges(userId: string): Promise<Result<Badge[], PointError>>;
}

interface PointAward {
  basePoints: number;
  bonusPoints: number;
  totalPoints: number;
  newTotal: number;  // 加算後の累計ポイント
}

interface Badge {
  id: string;
  name: string;
  description: string;
  awardedAt: string;
}
```

**Implementation Notes**
- ポイントはuser_profiles.pointsに累計として保存（履歴テーブルなし）
- 基本ポイント: 投稿1件につき10pt
- 品質ボーナス: 時間帯記載+5pt、混雑情報+5pt、注文・会計情報+5pt
- 公開ボーナス: なし（公開を強制しない設計）
- バッジ: 公開投稿数に応じて付与（初めて、週1、10件等）

---

### Infrastructure

#### PlaceCache

| Field | Detail |
|-------|--------|
| Intent | Google Places APIレスポンスのキャッシュ |
| Requirements | 10.4, 10.5 |

**Responsibilities & Constraints**
- place_idをキーとしたキャッシュ管理
- TTL 24時間での自動失効
- キャッシュミス時のAPI呼び出し

**Dependencies**
- External: Redis or Next.js unstable_cache (P0)

**Contracts**: Service [x]

##### Service Interface
```typescript
interface PlaceCache {
  get(placeId: string): Promise<PlaceDetails | null>;
  set(placeId: string, data: PlaceDetails, ttlSeconds?: number): Promise<void>;
  invalidate(placeId: string): Promise<void>;
}
```

**Implementation Notes**
- 初期実装: Next.js unstable_cache（インフラ追加不要）
- スケール時: Redisへ移行検討
- TTL: 86400秒（24時間）

---

## Data Models

### Domain Model

> **Note**: `place_id`はGoogle Places APIの外部参照ID。店舗詳細情報（住所、営業時間等）はDBに永続保存せず、表示時にAPIから取得しPlaceCacheでキャッシュする。
>
> **店名のスナップショット**: `place_display_name`はユーザーが店舗を選択した時点の店名を保存。マイページの投稿一覧等ではAPI呼び出しなしで店名を表示可能。店舗詳細ページでは最新情報をAPIから取得する。
>
> **親テーブル設計**: `posts`テーブルは公開可能投稿（store_profiles, visit_logs）の共通属性を持つ親テーブル。将来的な投稿保存・リアクション機能を統一的に扱うための拡張ポイント。

```mermaid
erDiagram
    User ||--o{ Post : creates
    Post ||--o| StoreProfile : "has (post_type=store_profile)"
    Post ||--o| VisitLog : "has (post_type=visit_log)"
    User ||--o{ PersonalLog : owns
    User ||--o{ UserBookmark : has
    User ||--|| UserProfile : has
    User ||--o{ Badge : earns
    User ||--o{ Follow : follows
    User ||--o{ Follow : followed_by
    VisitLog ||--o| PersonalLog : has

    User {
        uuid id PK
        string email
        timestamp created_at
    }

    UserProfile {
        uuid id PK
        uuid user_id FK
        string display_name
        string avatar_url
        string account_visibility "public/private"
        int points
        jsonb concern_points
        string person_type
        boolean is_person_type_public
        string gender
        boolean is_gender_public
        int age
        boolean is_age_public
    }

    Post {
        uuid id PK
        uuid user_id FK
        string post_type "store_profile/visit_log"
        string place_id "Google Places API"
        string place_display_name "選択時スナップショット"
        boolean is_public
        timestamp created_at
        timestamp updated_at
    }

    StoreProfile {
        uuid id PK
        uuid post_id FK "親テーブル参照"
        string toilet_existence
        string toilet_location
        int toilet_accessibility
        int toilet_cleanliness
        int seat_distance
        int noise_level
        string takeout_available
        string leftover_packable
        jsonb ordering_methods
        boolean has_call_bell
        string payment_timing
        string has_self_checkout
        string cash_only
        string reservation_available
        string reservation_required
        jsonb reservation_methods
        text reservation_notes
        string time_limit
        string time_limit_duration
        text stay_notes
    }

    VisitLog {
        uuid id PK
        uuid post_id FK "親テーブル参照"
        date visit_date
        string day_of_week
        string time_slot
        int crowdedness
        string wait_time_seating
        string wait_time_serving
        int portion_size
        text memo
    }

    PersonalLog {
        uuid id PK
        uuid visit_log_id FK
        uuid user_id FK
        int anxiety_before
        int anxiety_after
        text personal_memo
        text condition_notes
    }

    UserBookmark {
        uuid id PK
        uuid user_id FK
        string place_id "Google Places API"
        string bookmark_type
        timestamp added_at
    }

    Follow {
        uuid id PK
        uuid follower_id FK
        uuid following_id FK
        timestamp created_at
    }

    Badge {
        uuid id PK
        uuid user_id FK
        string badge_type
        timestamp awarded_at
    }
```

### Logical Data Model

**Structure Definition**:
- `users`: Supabase Auth管理（auth.users）
- `user_profiles`: 1:1でusersに紐づく。表示名、アバター、アカウント公開設定、累計ポイント、属性。RLSで自分のみアクセス可
- `is_visible_to_public()`: 投稿の公開可視性判定関数（is_public AND account_visibility を1箇所で判定）
- `get_public_user_profile()`: 他ユーザーの公開プロフィール取得用SECURITY DEFINER関数（アカウント非公開時はnull）
- `posts`: **公開可能投稿の親テーブル**。共通属性（user_id, post_type, place_id, is_public等）を持つ。将来的な投稿保存・リアクション機能の拡張ポイント
- `store_profiles`: 店舗プロファイル（変わりにくい情報）。posts.id（post_type='store_profile'）を外部キーとして参照
- `visit_logs`: 来店ログ（その日で変わる情報）。posts.id（post_type='visit_log'）を外部キーとして参照
- `personal_logs`: パーソナルログ（visit_logsに紐づく、RLS分離）
- `user_bookmarks`: お気に入り/行きたいを統合（bookmark_typeで区別）
- `follows`: ユーザー間フォロー関係
- `badges`: バッジ（ゲーミフィケーション）

**親テーブル設計の利点**:
- 投稿保存（ブックマーク）機能: `saved_posts(user_id, post_id)`で統一的に実装可能
- リアクション機能: `post_reactions(user_id, post_id, reaction_type)`で統一的に実装可能
- 投稿横断検索: `posts`テーブルでplace_id検索すれば両タイプの投稿を効率的に取得
- RLSポリシー: 共通属性に対するポリシーを`posts`テーブルに集約、子テーブルは型固有データのみ管理

**可視性ルール（1箇所集約）**:
- 投稿が他ユーザーに見える条件: `is_public = true AND account_visibility = 'public'`
- この判定は`is_visible_to_public()`関数に集約 → ルール変更時の修正が1箇所で済む
- 集計クエリも同じ関数を使用することで一貫性を保証

**セキュリティ方針**:
- すべてのテーブルアクセスはログイン必須（`TO authenticated`）
- 匿名ユーザー（`anon`ロール）はデータアクセス不可
- 他ユーザーの公開プロフィール/投稿はSECURITY DEFINER関数または`is_visible_to_public()`で判定

**Consistency & Integrity**:
- store_profiles.user_id, visit_logs.user_id → auth.users.id（外部キー）
- personal_logs.user_id → auth.users.id（RLS用）
- follows: follower_id ≠ following_id（自己フォロー禁止）
- place_idはGoogle Places由来、DBでは参照整合性なし（外部データ）

### Physical Data Model

**For Supabase PostgreSQL**:

```sql
-- ユーザープロフィール (user_profiles)
CREATE TABLE user_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- プロフィールID
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE NOT NULL,         -- ユーザーID
  display_name TEXT,                                                                -- 表示名
  avatar_url TEXT,                                                                  -- アバター画像URL
  account_visibility TEXT NOT NULL DEFAULT 'public'                                 -- アカウント公開設定
    CHECK (account_visibility IN ('public', 'private')),
  points INTEGER DEFAULT 0,                                                         -- 累計ポイント
  concern_points JSONB DEFAULT '[]'::jsonb                                          -- 気にするポイント（複数選択）
    CHECK (jsonb_typeof(concern_points) = 'array'),
  person_type TEXT CHECK (person_type IN ('affected', 'not_affected', 'no_answer')),-- 当事者区分
  is_person_type_public BOOLEAN DEFAULT false,                                      -- 当事者区分の公開フラグ
  gender TEXT CHECK (gender IN ('male', 'female', 'other', 'no_answer')),           -- 性別
  is_gender_public BOOLEAN DEFAULT false,                                           -- 性別の公開フラグ
  age SMALLINT CHECK (age >= 0 AND age <= 150),                                     -- 年齢
  is_age_public BOOLEAN DEFAULT false,                                              -- 年齢の公開フラグ
  created_at TIMESTAMPTZ DEFAULT now(),                                             -- 作成日時
  updated_at TIMESTAMPTZ DEFAULT now()                                              -- 更新日時
);

-- ============================================================
-- 投稿親テーブル (posts) - 公開可能投稿の共通属性
-- ============================================================
-- 将来的な拡張ポイント:
--   - saved_posts(user_id, post_id) で投稿保存（ブックマーク）機能
--   - post_reactions(user_id, post_id, reaction_type) でリアクション機能
-- ============================================================
CREATE TABLE posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- 投稿ID
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,                -- 投稿者ユーザーID
  post_type TEXT NOT NULL CHECK (post_type IN ('store_profile', 'visit_log')),      -- 投稿種別
  place_id TEXT NOT NULL,                                                           -- Google Place ID
  place_display_name TEXT NOT NULL,                                                 -- 店名（選択時スナップショット）
  is_public BOOLEAN NOT NULL,                                                       -- 公開フラグ
  created_at TIMESTAMPTZ DEFAULT now(),                                             -- 作成日時
  updated_at TIMESTAMPTZ DEFAULT now()                                              -- 更新日時
);

CREATE INDEX idx_posts_user_id ON posts(user_id);
CREATE INDEX idx_posts_place_id ON posts(place_id);
CREATE INDEX idx_posts_post_type ON posts(post_type);
CREATE INDEX idx_posts_is_public ON posts(is_public) WHERE is_public = true;

-- 店舗プロファイル (store_profiles) - 変わりにくい情報
-- posts(post_type='store_profile')の子テーブル
CREATE TABLE store_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- 店舗プロファイルID
  post_id UUID REFERENCES posts(id) ON DELETE CASCADE UNIQUE NOT NULL,              -- 親テーブル参照
  -- トイレ
  toilet_existence TEXT CHECK (toilet_existence IN ('yes', 'no', 'unknown')),       -- 店内トイレ有無
  toilet_location TEXT,                                                             -- トイレの場所
  toilet_accessibility SMALLINT CHECK (toilet_accessibility BETWEEN 1 AND 5),       -- トイレの行きやすさ（1:行きやすい〜5:行きにくい）
  toilet_cleanliness SMALLINT CHECK (toilet_cleanliness BETWEEN 1 AND 5),           -- トイレの清潔感（1:きれい〜5:気になる）
  -- 空間
  seat_distance SMALLINT CHECK (seat_distance BETWEEN 1 AND 5),                     -- 席間距離（1:広い〜5:近い）
  noise_level SMALLINT CHECK (noise_level BETWEEN 1 AND 5),                         -- 店内音量（1:静か〜5:うるさい）
  -- 持ち帰り
  takeout_available TEXT CHECK (takeout_available IN ('yes', 'no', 'unknown')),     -- テイクアウト可否
  leftover_packable TEXT CHECK (leftover_packable IN ('yes', 'no', 'unknown')),     -- 食べ残し持ち帰り可否
  -- 注文
  ordering_methods JSONB DEFAULT '[]'::jsonb                                        -- 注文方法（複数選択）
    CHECK (jsonb_typeof(ordering_methods) = 'array'),
  has_call_bell BOOLEAN,                                                            -- 呼び出しベル有無
  -- 会計
  payment_timing TEXT CHECK (payment_timing IN ('before', 'after', 'unknown')),     -- 会計タイミング
  has_self_checkout TEXT CHECK (has_self_checkout IN ('yes', 'no', 'unknown')),     -- セルフ会計有無
  cash_only TEXT CHECK (cash_only IN ('yes', 'no', 'unknown')),                     -- 現金のみ
  -- 予約
  reservation_available TEXT CHECK (reservation_available IN ('yes', 'no', 'unknown')), -- 予約可否
  reservation_required TEXT CHECK (reservation_required IN ('yes', 'no', 'unknown')),   -- 予約必須
  reservation_methods JSONB DEFAULT '[]'::jsonb                                     -- 予約手段（複数選択）
    CHECK (jsonb_typeof(reservation_methods) = 'array'),
  reservation_notes TEXT,                                                           -- 予約に関する補足
  -- 滞在条件
  time_limit TEXT CHECK (time_limit IN ('none', 'limited', 'unknown')),             -- 時間制限有無
  time_limit_duration TEXT,                                                         -- 制限時間
  stay_notes TEXT                                                                   -- 滞在条件の補足
);

CREATE INDEX idx_store_profiles_post_id ON store_profiles(post_id);

-- 来店ログ (visit_logs) - その日で変わる情報
-- posts(post_type='visit_log')の子テーブル
CREATE TABLE visit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- 来店ログID
  post_id UUID REFERENCES posts(id) ON DELETE CASCADE UNIQUE NOT NULL,              -- 親テーブル参照
  -- 日時
  visit_date DATE,                                                                  -- 来店日
  day_of_week TEXT CHECK (day_of_week IN ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')), -- 曜日
  time_slot TEXT CHECK (time_slot IN ('morning', 'lunch', 'afternoon', 'dinner', 'night')),  -- 時間帯
  -- 混雑・待ち時間
  crowdedness SMALLINT CHECK (crowdedness BETWEEN 1 AND 5),                         -- 混雑度（1:空いている〜5:混雑）
  wait_time_seating TEXT CHECK (wait_time_seating IN ('0','5','10','15','30','45','60','60+')), -- 席に着くまでの待ち時間（分）
  wait_time_serving TEXT CHECK (wait_time_serving IN ('0','5','10','15','30','45','60','60+')), -- 提供までの待ち時間（分）
  -- 食事量
  portion_size SMALLINT CHECK (portion_size BETWEEN 1 AND 5),                       -- 食事量（1:少ない〜5:多い）
  -- メモ
  memo TEXT                                                                         -- メモ
);

CREATE INDEX idx_visit_logs_post_id ON visit_logs(post_id);

-- パーソナルログ (personal_logs) - 完全分離・常に非公開
-- visit_logsの子テーブル（1:0..1の関係）
CREATE TABLE personal_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- パーソナルログID
  visit_log_id UUID REFERENCES visit_logs(id) ON DELETE CASCADE UNIQUE NOT NULL,    -- 来店ログID
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,                -- ユーザーID（RLS用）
  anxiety_before SMALLINT CHECK (anxiety_before BETWEEN 1 AND 10),                  -- 不安度Before（1:低い〜10:高い）
  anxiety_after SMALLINT CHECK (anxiety_after BETWEEN 1 AND 10),                    -- 不安度After（1:低い〜10:高い）
  personal_memo TEXT,                                                               -- 個人メモ
  condition_notes TEXT,                                                             -- 体調メモ
  created_at TIMESTAMPTZ DEFAULT now(),                                             -- 作成日時
  updated_at TIMESTAMPTZ DEFAULT now()                                              -- 更新日時
);

CREATE INDEX idx_personal_logs_user_id ON personal_logs(user_id);
CREATE INDEX idx_personal_logs_visit_log_id ON personal_logs(visit_log_id);

-- ユーザーブックマーク (user_bookmarks) - お気に入り/行きたい統合
CREATE TABLE user_bookmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- ブックマークID
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,                -- ユーザーID
  place_id TEXT NOT NULL,                                                           -- Google Place ID
  bookmark_type TEXT NOT NULL CHECK (bookmark_type IN ('favorite', 'want_to_go')),  -- ブックマーク種別
  added_at TIMESTAMPTZ DEFAULT now(),                                               -- 追加日時
  UNIQUE(user_id, place_id, bookmark_type)
);

CREATE INDEX idx_user_bookmarks_user_id ON user_bookmarks(user_id);
CREATE INDEX idx_user_bookmarks_type ON user_bookmarks(bookmark_type);

-- フォロー (follows)
CREATE TABLE follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- フォローID
  follower_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,            -- フォロワーのユーザーID
  following_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,           -- フォロー対象のユーザーID
  created_at TIMESTAMPTZ DEFAULT now(),                                             -- フォロー日時
  UNIQUE(follower_id, following_id),
  CHECK (follower_id != following_id)
);

CREATE INDEX idx_follows_follower ON follows(follower_id);
CREATE INDEX idx_follows_following ON follows(following_id);

-- バッジ (badges)
CREATE TABLE badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),                                    -- バッジID
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,                -- ユーザーID
  badge_type TEXT NOT NULL,                                                         -- バッジ種別
  awarded_at TIMESTAMPTZ DEFAULT now(),                                             -- 獲得日時
  UNIQUE(user_id, badge_type)
);

-- ============================================================
-- updated_at 自動更新トリガ
-- ============================================================

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_store_profiles_updated_at
  BEFORE UPDATE ON store_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_visit_logs_updated_at
  BEFORE UPDATE ON visit_logs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_personal_logs_updated_at
  BEFORE UPDATE ON personal_logs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- RLSポリシー
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE badges ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- 可視性判定関数（公開判定ロジックを1箇所に集約）
-- ============================================================

-- 投稿の公開可視性判定（store_profiles, visit_logs共通）
-- 条件: is_public = true AND アカウント公開設定 = 'public'
CREATE OR REPLACE FUNCTION is_visible_to_public(
  post_user_id UUID,
  post_is_public BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT
    post_is_public = true
    AND EXISTS (
      SELECT 1 FROM user_profiles
      WHERE user_id = post_user_id
      AND account_visibility = 'public'
    )
$$;

-- 関数のEXECUTE権限をauthenticatedロールのみに制限
REVOKE ALL ON FUNCTION is_visible_to_public(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_visible_to_public(UUID, BOOLEAN) TO authenticated;

-- ============================================================
-- user_profiles
-- ============================================================

-- user_profiles: 自分のみ（RLSで行レベル制御、他ユーザーの公開情報は関数経由で取得）
CREATE POLICY "Users can view own profile" ON user_profiles
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can update own profile" ON user_profiles
  FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can insert own profile" ON user_profiles
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);

-- 公開プロフィール取得用SECURITY DEFINER関数（MVP: display_name, avatar_urlのみ）
-- RLSをバイパスして必要最小限のカラムのみ返却
-- アカウント非公開の場合はNULLを返す
CREATE OR REPLACE FUNCTION get_public_user_profile(target_user_id UUID)
RETURNS TABLE (
  user_id UUID,
  display_name TEXT,
  avatar_url TEXT
)
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql AS $$
BEGIN
  -- 認証チェック（匿名ユーザーは不可）
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  RETURN QUERY
  SELECT
    up.user_id,
    up.display_name,
    up.avatar_url
  FROM user_profiles up
  WHERE up.user_id = target_user_id
    AND up.account_visibility = 'public';  -- アカウント公開時のみ返却
END;
$$;

-- ============================================================
-- posts（投稿親テーブル - 可視性判定関数を使用）
-- ============================================================

-- 本人: 全件閲覧可能
CREATE POLICY "Users can view own posts" ON posts
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

-- 他人: is_visible_to_public関数で判定（is_public AND account_visibility）
CREATE POLICY "Users can view public posts" ON posts
  FOR SELECT TO authenticated USING (
    is_visible_to_public(user_id, is_public)
  );

CREATE POLICY "Users can insert own posts" ON posts
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can update own posts" ON posts
  FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can delete own posts" ON posts
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);

-- ============================================================
-- store_profiles（posts経由でRLS判定）
-- ============================================================

-- store_profilesはposts.idを参照するため、postsのRLSで制御される
-- store_profiles自体は型固有データのみを持つ
CREATE POLICY "Users can view store profiles via posts" ON store_profiles
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = store_profiles.post_id
        AND (
          (SELECT auth.uid()) = posts.user_id
          OR is_visible_to_public(posts.user_id, posts.is_public)
        )
    )
  );

CREATE POLICY "Users can insert own store profiles" ON store_profiles
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = store_profiles.post_id
        AND (SELECT auth.uid()) = posts.user_id
        AND posts.post_type = 'store_profile'
    )
  );

CREATE POLICY "Users can update own store profiles" ON store_profiles
  FOR UPDATE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = store_profiles.post_id
        AND (SELECT auth.uid()) = posts.user_id
    )
  );

CREATE POLICY "Users can delete own store profiles" ON store_profiles
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = store_profiles.post_id
        AND (SELECT auth.uid()) = posts.user_id
    )
  );

-- ============================================================
-- visit_logs（posts経由でRLS判定）
-- ============================================================

-- visit_logsはposts.idを参照するため、postsのRLSで制御される
CREATE POLICY "Users can view visit logs via posts" ON visit_logs
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = visit_logs.post_id
        AND (
          (SELECT auth.uid()) = posts.user_id
          OR is_visible_to_public(posts.user_id, posts.is_public)
        )
    )
  );

CREATE POLICY "Users can insert own visit logs" ON visit_logs
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = visit_logs.post_id
        AND (SELECT auth.uid()) = posts.user_id
        AND posts.post_type = 'visit_log'
    )
  );

CREATE POLICY "Users can update own visit logs" ON visit_logs
  FOR UPDATE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = visit_logs.post_id
        AND (SELECT auth.uid()) = posts.user_id
    )
  );

CREATE POLICY "Users can delete own visit logs" ON visit_logs
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM posts
      WHERE posts.id = visit_logs.post_id
        AND (SELECT auth.uid()) = posts.user_id
    )
  );

-- personal_logs: 自分のみ（完全分離）
CREATE POLICY "Users can view own personal logs" ON personal_logs
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can insert own personal logs" ON personal_logs
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can update own personal logs" ON personal_logs
  FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Users can delete own personal logs" ON personal_logs
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);

-- user_bookmarks: 自分のみ
CREATE POLICY "Users can manage own bookmarks" ON user_bookmarks
  FOR ALL TO authenticated USING ((SELECT auth.uid()) = user_id);

-- follows: 自分がフォロワーまたはフォロイーの関係を閲覧可、自分のフォローのみ追加・削除
CREATE POLICY "Users can view follows" ON follows
  FOR SELECT TO authenticated USING (
    (SELECT auth.uid()) = follower_id OR
    (SELECT auth.uid()) = following_id
  );
CREATE POLICY "Users can follow others" ON follows
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = follower_id);
CREATE POLICY "Users can unfollow" ON follows
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = follower_id);

-- badges: 自分のみ
CREATE POLICY "Users can view own badges" ON badges
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
```

---

## Error Handling

### Error Strategy

- **User Errors (4xx)**:
  - 入力バリデーションエラー → 該当フィールドにエラーメッセージ表示
  - 未認証 → ログインページへリダイレクト
  - 権限エラー → トースト通知で説明
- **System Errors (5xx)**:
  - API障害 → グレースフルデグラデーション（キャッシュ利用、部分表示）
  - DB障害 → リトライ + エラー画面
- **Business Logic Errors (422)**:
  - 投稿バリデーション失敗 → 具体的な条件説明

### Error Categories and Responses

| Category | Error | Response | User Message |
|----------|-------|----------|--------------|
| Validation | 店舗未選択 | 400 | 店舗を選択してください |
| Validation | 全項目未入力 | 400 | 少なくとも1つの項目を入力してください |
| Validation | 公開設定未選択 | 400 | 公開/非公開を選択してください |
| Auth | 未認証 | 401 | ログインが必要です |
| Auth | セッション期限切れ | 401 | 再ログインしてください |
| NotFound | 投稿不存在 | 404 | この投稿は存在しません |
| External | Places API障害 | 503 | 店舗情報を取得できません。しばらくしてから再試行してください |
| External | Places APIレート制限 | 429 | リクエストが多すぎます。しばらくお待ちください |
| System | DB接続エラー | 500 | システムエラーが発生しました |

### Monitoring

- Supabase Dashboard: DB/Auth監視
- Google Cloud Console: Places API使用量・エラー監視
- Vercel Analytics: Next.jsパフォーマンス監視
- エラー発生時: Sentry等でのログ収集（実装フェーズで決定）

---

## Testing Strategy

### Unit Tests
- StoreProfileService: 店舗プロファイル作成バリデーション、公開/非公開ロジック
- VisitLogService: 来店ログ作成バリデーション、公開/非公開ロジック
- AggregationService: 平均値・分布計算ロジック
- PointService: ポイント計算ロジック
- PlaceCache: キャッシュヒット/ミス動作

### Integration Tests
- 認証フロー: Google OAuth → セッション作成 → 保護ルートアクセス
- 投稿フロー: 店舗検索 → 投稿作成 → DB保存 → 一覧表示
- 公開切替: 非公開→公開変更 → プレビュー表示 → 確認 → 反映
- RLS検証: 他ユーザーのpersonal_logsアクセス不可確認

### E2E Tests
- ログイン → マップ表示 → 店舗検索 → 詳細表示 → 投稿作成
- マイページ → 投稿編集 → 公開設定変更
- お気に入り追加 → お気に入り一覧確認

### Performance Tests
- Places API呼び出し: キャッシュ効果測定
- 投稿集計クエリ: 大量データ時のパフォーマンス
- マップ表示: 多数マーカー表示時のレンダリング

---

## Security Considerations

### 認証・認可
- Supabase Auth + Cookie-based認証（HTTP-only）
- Middleware経由でのセッション検証
- RLSによる行レベルアクセス制御

### データ保護
- パーソナルログはRLSで完全分離
- センシティブデータはVault暗号化検討
- at rest: AES-256、in transit: TLS

### APIキーセキュリティ
- Google Maps APIキー: ドメイン制限設定
- Supabase service_role: サーバーサイドのみ使用
- anon keyはRLS有効化前提で使用

### 脆弱性対策
- Next.js 15.2.3以上使用（CVE-2025-29927対応）
- 依存パッケージの定期アップデート
- 入力サニタイゼーション

---

## Performance & Scalability

### Target Metrics
- 初期表示: LCP < 2.5s
- 店舗検索レスポンス: < 500ms
- 投稿保存: < 1s

### Caching Strategy
- Places API: 24時間キャッシュ（unstable_cache / Redis）
- 集計結果: マテリアライズドビュー検討
- 静的アセット: CDN（Vercel Edge）

### Scaling Approaches
- Supabase: 自動スケーリング（Proプラン以上）
- Next.js: Vercel Edge Functions
- 画像: 将来的にSupabase Storage + CDN
