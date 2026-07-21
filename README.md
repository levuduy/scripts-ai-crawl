# 🏏 Sport Versus — Cricket Data Toolkit v3.0

Bộ công cụ CLI (Command Line Interface) chuyên dụng để thu thập, tổ hợp, và cào dữ liệu Cricket từ **SportMonks API**.

---

## 📋 Mục lục

- [Cài đặt](#-cài-đặt)
- [Cấu hình](#-cấu-hình)
- [Tổng quan các Mode](#-tổng-quan-các-mode)
- [Hướng dẫn chi tiết từng Mode](#-hướng-dẫn-chi-tiết-từng-mode)
  - [1. crawl_teams](#1-crawl_teams)
  - [2. make_player_matchup](#2-make_player_matchup)
  - [3. make_team_matchup](#3-make_team_matchup)
  - [4. crawl_player_matchup](#4-crawl_player_matchup)
  - [5. crawl_team_matchup](#5-crawl_team_matchup)
- [Quy trình vận hành hoàn chỉnh (Pipeline)](#-quy-trình-vận-hành-hoàn-chỉnh-pipeline)
- [Cấu trúc file Output](#-cấu-trúc-file-output)
- [Tối ưu hiệu năng](#-tối-ưu-hiệu-năng)
- [Xử lý sự cố](#-xử-lý-sự-cố)
- [Cấu trúc thư mục](#-cấu-trúc-thư-mục)

---

## 🔧 Cài đặt

### Yêu cầu hệ thống
- **Node.js** >= 18.x
- **npm** >= 9.x
- Tài khoản **SportMonks** với API Token (Cricket API v2.0)

### Các bước

```bash
# 1. Di chuyển vào thư mục scripts
cd sport-versus/scripts

# 2. Cài đặt các thư viện cần thiết
npm install

# 3. Tạo file .env chứa API token
#    (Xem mục Cấu hình bên dưới)
```

### Thư viện sử dụng

| Thư viện    | Mục đích                                         |
|-------------|--------------------------------------------------|
| `axios`     | HTTP client gọi API SportMonks                   |
| `csv-parser`| Đọc file CSV dạng stream (tiết kiệm RAM)        |
| `dotenv`    | Load biến môi trường từ file `.env`              |
| `p-limit`   | Giới hạn số luồng chạy song song (Concurrency)  |

---

## ⚙️ Cấu hình

Tạo file `.env` trong thư mục `scripts/` với nội dung:

```env
SPORTMONKS_CRICKET_TOKEN=your_api_token_here
```

> **Lấy API Token ở đâu?**
> Đăng ký tại [sportmonks.com/cricket-api](https://www.sportmonks.com/cricket-api), vào Dashboard → API Tokens → Copy.

### Tham số cấu hình nâng cao (trong code)

| Tham số           | Giá trị mặc định | Mô tả                                     |
|-------------------|-------------------|--------------------------------------------|
| `CONCURRENCY`     | `5`               | Số luồng API chạy song song               |
| `MAX_RETRIES`     | `3`               | Số lần thử lại khi gặp lỗi 429/mạng       |
| `RETRY_DELAY_MS`  | `3000`            | Thời gian chờ giữa các lần retry (ms)     |
| `INTER_REQUEST_MS`| `150`             | Khoảng cách giữa 2 API call liên tiếp (ms)|

---

## 🗺️ Tổng quan các Mode

```
node index.js --mode <mode> [options]
```

| Mode                     | Mô tả                                                              | Input                  | Output                                          |
|--------------------------|---------------------------------------------------------------------|------------------------|-------------------------------------------------|
| `crawl_teams`            | Quét toàn bộ đội từ API SportMonks                                  | —                      | `all_teams.csv`                                 |
| `make_player_matchup`    | Tổ hợp chập 2 các cầu thủ nổi tiếng                               | `cricketers.csv`       | `player_matchups.csv`                           |
| `make_team_matchup`      | Tổ hợp chập 2 các đội (National × National, Franchise × Franchise) | `all_teams.csv`        | `team_matchups.csv`                             |
| `crawl_player_matchup`   | Cào dữ liệu thống kê cầu thủ từ file matchup                      | File CSV 1 cột         | `output_players.csv`                            |
| `crawl_team_matchup`     | Cào dữ liệu thống kê đội + bảng điểm chi tiết                     | File CSV 1 cột         | `output_teams.csv` + `output_scorecards.csv`    |

Khi chạy `node index.js` mà không truyền `--mode`, script sẽ in ra bảng hướng dẫn sử dụng (Usage).

---

## 📖 Hướng dẫn chi tiết từng Mode

### 1. `crawl_teams`

Quét toàn bộ danh sách các đội Cricket từ SportMonks API (tự động phân trang).

```bash
node index.js --mode crawl_teams
```

**Output**: `all_teams.csv`

| Cột            | Mô tả                                              |
|----------------|-----------------------------------------------------|
| `id`           | ID đội trên SportMonks                              |
| `name`         | Tên đội (VD: "India", "Mumbai Indians")             |
| `national_team`| `true` nếu là Đội tuyển Quốc gia, `false` nếu CLB  |
| `country_id`   | ID quốc gia liên kết                                |

**Ví dụ output**:
```csv
id,name,national_team,country_id
1,India,true,1
2,Australia,true,2
38,Chennai Super Kings,false,1
```

---

### 2. `make_player_matchup`

Đọc file `cricketers.csv`, lọc cầu thủ theo số trận thi đấu, và tổ hợp chập 2 (A vs B, không lặp B vs A).

```bash
# Mặc định: lọc cầu thủ có >= 30 trận
node index.js --mode make_player_matchup

# Tùy chỉnh: chỉ lấy cầu thủ có >= 50 trận
node index.js --mode make_player_matchup --min-matches 50

# Siêu sao: chỉ lấy cầu thủ có >= 100 trận
node index.js --mode make_player_matchup --min-matches 100
```

**Tham số**:

| Tham số          | Bắt buộc | Mặc định | Mô tả                                            |
|------------------|----------|----------|---------------------------------------------------|
| `--min-matches`  | Không    | `30`     | Ngưỡng tổng số trận (Test + ODI + T20) tối thiểu |

**Cách tính**: `Tổng trận = Test + ODI + T20`. Cầu thủ nào có tổng < ngưỡng sẽ bị loại.

**Output**: `player_matchups.csv` (1 cột duy nhất)

```csv
Player Keyword
Virat Kohli vs Rohit Sharma
Virat Kohli vs Babar Azam
Rohit Sharma vs Babar Azam
```

**Bảng ước tính số lượng tổ hợp**:

| `--min-matches` | Số cầu thủ (ước tính) | Số tổ hợp (ước tính) |
|-----------------|----------------------|----------------------|
| `30`            | ~1,600               | ~1,300,000           |
| `50`            | ~1,000               | ~500,000             |
| `100`           | ~500                 | ~125,000             |

---

### 3. `make_team_matchup`

Đọc file `all_teams.csv` (phải chạy `crawl_teams` trước), tách thành 2 nhóm:
- **National** (Đội tuyển Quốc gia): chỉ ghép cặp với National
- **Franchise** (Câu lạc bộ): chỉ ghép cặp với Franchise

```bash
node index.js --mode make_team_matchup
```

> ⚠️ **Yêu cầu**: Phải chạy `--mode crawl_teams` trước để tạo file `all_teams.csv`.

**Output**: `team_matchups.csv` (1 cột duy nhất)

```csv
Team Keyword
India vs Australia
India vs England
Chennai Super Kings vs Mumbai Indians
```

**Quy tắc ghép cặp**:
- ✅ India vs Australia (National × National)
- ✅ CSK vs MI (Franchise × Franchise)
- ❌ India vs CSK (National × Franchise) → **KHÔNG BAO GIỜ xảy ra**

---

### 4. `crawl_player_matchup`

Cào dữ liệu thống kê sự nghiệp (Career Stats) của các cặp cầu thủ từ file CSV đầu vào.

```bash
# Cào 500 cặp đầu tiên từ file player_matchups.csv
node index.js --mode crawl_player_matchup --file player_matchups.csv --limit 500

# Cào TOÀN BỘ file (không giới hạn)
node index.js --mode crawl_player_matchup --file player_matchups.csv
```

**Tham số**:

| Tham số    | Bắt buộc | Mô tả                                                     |
|------------|----------|------------------------------------------------------------|
| `--file`   | ✅ Có    | Tên file CSV đầu vào (phải có cột `Player Keyword`)       |
| `--limit`  | Không    | Số lượng matchup tối đa muốn cào. Bỏ qua = cào hết.      |

**File input yêu cầu** (1 cột duy nhất):
```csv
Player Keyword
Virat Kohli vs Rohit Sharma
Babar Azam vs Kane Williamson
```

**Output**: `output_players.csv`

| Cột                  | Mô tả                                  |
|----------------------|-----------------------------------------|
| `Keyword`            | Keyword gốc (VD: "Virat Kohli vs ...")  |
| `PlayerA_Name`       | Tên cầu thủ A                          |
| `PlayerA_ID`         | ID trên SportMonks                      |
| `PlayerA_Matches`    | Tổng số trận                            |
| `PlayerA_Runs`       | Tổng số điểm ghi được (Runs)           |
| `PlayerA_HighestScore`| Điểm cao nhất trong 1 trận             |
| `PlayerA_100s`       | Số trận ghi 100+ điểm (Century)        |
| `PlayerA_50s`        | Số trận ghi 50+ điểm (Half-century)    |
| `PlayerA_Average`    | Điểm trung bình (Batting Average)      |
| `PlayerA_StrikeRate` | Tỉ lệ đánh bóng (Strike Rate)          |
| `PlayerB_*`          | Tương tự cho cầu thủ B                 |
| `Status`             | "OK" hoặc mô tả lỗi                    |

---

### 5. `crawl_team_matchup`

Cào dữ liệu thống kê đội **VÀ** bảng điểm chi tiết (Scorecard) của toàn bộ lịch sử đối đầu.

```bash
# Cào 100 cặp đầu tiên
node index.js --mode crawl_team_matchup --file team_matchups.csv --limit 100

# Cào toàn bộ
node index.js --mode crawl_team_matchup --file team_matchups.csv
```

**Tham số**:

| Tham số    | Bắt buộc | Mô tả                                                    |
|------------|----------|-----------------------------------------------------------|
| `--file`   | ✅ Có    | Tên file CSV đầu vào (phải có cột `Team Keyword`)        |
| `--limit`  | Không    | Số lượng matchup tối đa muốn cào. Bỏ qua = cào hết.     |

**File input yêu cầu** (1 cột duy nhất):
```csv
Team Keyword
India vs Australia
Chennai Super Kings vs Mumbai Indians
```

**Output 1**: `output_teams.csv`

| Cột              | Mô tả                                          |
|------------------|-------------------------------------------------|
| `Keyword`        | Keyword gốc                                    |
| `Matchup_ID`     | Khóa liên kết (VD: `1_2`) dùng để join Scorecard|
| `TeamA_Name`     | Tên đội A                                       |
| `TeamA_ID`       | ID đội A trên SportMonks                        |
| `TeamA_Trophies` | Số danh hiệu lớn                                |
| `TeamB_Name`     | Tên đội B                                       |
| `TeamB_ID`       | ID đội B trên SportMonks                        |
| `TeamB_Trophies` | Số danh hiệu lớn                                |
| `Status`         | "OK" hoặc mô tả lỗi                             |

**Output 2**: `output_scorecards.csv`

Chứa **toàn bộ** lịch sử trận đấu giữa 2 đội, mỗi màn trình diễn cá nhân chiếm 1 dòng.

| Cột              | Mô tả                                                      |
|------------------|-------------------------------------------------------------|
| `Matchup_ID`     | Khóa liên kết đến `output_teams.csv` (VD: `1_2`)           |
| `Fixture_ID`     | ID trận đấu trên SportMonks                                 |
| `Date`           | Ngày diễn ra trận đấu                                       |
| `Venue`          | Sân vận động                                                 |
| `Inning`         | Số hiệp đấu (1, 2, 3, 4)                                   |
| `Team`           | Tên đội đang đánh bóng/ném bóng                             |
| `Role`           | `Batsman` hoặc `Bowler`                                      |
| `Player_Name`    | Tên cầu thủ                                                 |
| `Batting_Status` | Cách bị loại (VD: "c Smith b Anderson") hoặc "not out"      |
| `R_O`            | Runs (cho Batsman) hoặc Overs (cho Bowler)                   |
| `B_M`            | Balls faced (Batsman) hoặc Maidens (Bowler)                  |
| `4s_R`           | Số lượt đánh 4 điểm (Batsman) hoặc Runs conceded (Bowler)   |
| `6s_W`           | Số lượt đánh 6 điểm (Batsman) hoặc Wickets taken (Bowler)   |
| `SR_Econ`        | Strike Rate (Batsman) hoặc Economy Rate (Bowler)             |

---

## 🚀 Quy trình vận hành hoàn chỉnh (Pipeline)

Dưới đây là quy trình 5 bước để vận hành toàn bộ hệ thống từ A đến Z:

```
┌─────────────────────┐     ┌──────────────────────┐     ┌─────────────────────────┐
│  BƯỚC 1             │     │  BƯỚC 2              │     │  BƯỚC 3                 │
│  crawl_teams        │────▶│  make_team_matchup   │────▶│  crawl_team_matchup     │
│  → all_teams.csv    │     │  → team_matchups.csv │     │  → output_teams.csv     │
│                     │     │                      │     │  → output_scorecards.csv│
└─────────────────────┘     └──────────────────────┘     └─────────────────────────┘

┌─────────────────────────┐     ┌─────────────────────────┐
│  BƯỚC 4                 │     │  BƯỚC 5                 │
│  make_player_matchup    │────▶│  crawl_player_matchup   │
│  → player_matchups.csv  │     │  → output_players.csv   │
└─────────────────────────┘     └─────────────────────────┘
```

### Chạy lần lượt:

```bash
# Bước 1: Quét tất cả các đội
node index.js --mode crawl_teams

# Bước 2: Tạo tổ hợp cặp đấu đội
node index.js --mode make_team_matchup

# Bước 3: Cào dữ liệu team + scorecard (chạy lâu - cắm máy)
node index.js --mode crawl_team_matchup --file team_matchups.csv

# Bước 4: Tạo tổ hợp cặp đấu cầu thủ
node index.js --mode make_player_matchup --min-matches 50

# Bước 5: Cào dữ liệu cầu thủ (chạy lâu - cắm máy)
node index.js --mode crawl_player_matchup --file player_matchups.csv
```

> 💡 **Mẹo**: Ở bước 3 và 5, nếu muốn test trước, thêm `--limit 50` để chỉ cào 50 cặp đầu tiên.

---

## 📁 Cấu trúc file Output

```
scripts/
├── .env                      # API Token (KHÔNG commit lên Git)
├── index.js                  # Script chính
├── package.json              # Dependencies
├── cricketers.csv            # Danh sách 6,812 cầu thủ (input sẵn)
│
├── all_teams.csv             # [crawl_teams]        287 đội
├── player_matchups.csv       # [make_player_matchup] ~1.3M cặp cầu thủ
├── team_matchups.csv         # [make_team_matchup]   ~23K cặp đội
│
├── output_players.csv        # [crawl_player_matchup] Thống kê cầu thủ
├── output_teams.csv          # [crawl_team_matchup]   Thống kê đội
└── output_scorecards.csv     # [crawl_team_matchup]   Bảng điểm chi tiết
```

---

## ⚡ Tối ưu hiệu năng

### 1. Đa luồng (Concurrency)
- **5 luồng song song** (p-limit) — con số tối đa an toàn cho SportMonks Rate Limit.
- Mỗi luồng có khoảng cách 150ms giữa các API call.

### 2. In-Memory Player Cache
- Mỗi cầu thủ / đội chỉ được gọi API **MỘT LẦN DUY NHẤT**.
- Ví dụ: "Virat Kohli" xuất hiện trong 10,000 cặp đấu → chỉ tốn 1 API call. 9,999 lần sau lấy từ RAM.
- Có **Mutex Lock** để tránh 2 luồng cùng gọi API cho 1 cầu thủ.

### 3. Stream I/O (Zero RAM Bloat)
- Đọc file input bằng `csv-parser` stream (không load toàn bộ file vào RAM).
- Ghi file output bằng `fs.createWriteStream` (flush từng dòng xuống ổ cứng).
- RAM sử dụng: < 50MB kể cả khi xử lý file hàng triệu dòng.

### 4. Resume (Chống Crash)
- Khi bắt đầu chạy, script quét file output hiện có để biết những cặp đã cào.
- Nếu bị gián đoạn (cúp điện, rớt mạng), chạy lại lệnh y hệt → tự nhảy qua phần đã xong.
- **Không bao giờ phải cào lại từ đầu.**

### 5. Auto-Retry
- Khi gặp lỗi HTTP 429 (Rate Limit) hoặc lỗi mạng → tự động retry tối đa 3 lần.
- Thời gian chờ giữa retry: 3 giây (tăng dần).

---

## 🔥 Xử lý sự cố

### Lỗi: "SPORTMONKS_CRICKET_TOKEN not found"
```
✗ FATAL: SPORTMONKS_CRICKET_TOKEN not found in .env
```
**Giải pháp**: Tạo file `.env` trong thư mục `scripts/` với nội dung `SPORTMONKS_CRICKET_TOKEN=your_token`.

### Lỗi: "all_teams.csv not found"
```
✗ FATAL: all_teams.csv not found. Please run --mode crawl_teams first.
```
**Giải pháp**: Chạy `node index.js --mode crawl_teams` trước.

### Lỗi: "--file is required"
```
✗ FATAL: --file is required for crawl_player_matchup mode.
```
**Giải pháp**: Thêm tham số `--file <tên_file.csv>` vào câu lệnh.

### Quá nhiều "Skip" (not found)
Đây là hành vi bình thường. Script tìm kiếm tên trong API SportMonks — nếu tên cầu thủ/đội quá ngắn hoặc viết tắt, API có thể không tìm thấy. Các dòng "not found" sẽ **không được ghi vào file output**.

### Muốn chạy lại từ đầu (xóa dữ liệu cũ)
```bash
# Xóa toàn bộ file output
del output_players.csv output_teams.csv output_scorecards.csv

# Chạy lại
node index.js --mode crawl_team_matchup --file team_matchups.csv
```

---

## 📂 Cấu trúc thư mục

```
sport-versus/
├── scripts/                   # ← Bạn đang ở đây
│   ├── .env                   # API Token
│   ├── index.js               # Script chính (tất cả logic)
│   ├── package.json           # npm dependencies
│   ├── cricketers.csv         # Dataset 6,812 cầu thủ
│   └── README.md              # Tài liệu này

```

---

## 📜 License

Internal tool — Sport Versus Project.
