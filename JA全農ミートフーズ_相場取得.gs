const CONFIG = {
  // https://www.jazmf.co.jp/market/ に表示される実データの公式ページ
  DATA_URL:
    'https://www.usi.jazmf.co.jp/Souba_Web/SoubaKoukai/Market',

  // 空文字ならマイドライブ直下に保存します。
  // 特定フォルダへ保存する場合は、Google DriveのフォルダIDを入力してください。
  OUTPUT_FOLDER_ID: '',

  // Windowsのメモ帳などで日本語を判別しやすくするため、
  // UTF-8 BOMを付けます。
  ADD_UTF8_BOM: true,
};


/**
 * メイン処理
 *
 * 次の4ファイルを出力します。
 *
 * ・売立日.txt
 * ・売立日_テーブル.txt
 * ・価格_テーブル.txt
 * ・大阪価格_テーブル.txt
 */
function exportJazmfMarketToTxt() {
  const html = fetchHtml_(CONFIG.DATA_URL);

  // HTML内にあるtable要素を抽出
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];

  const targets = [
    {
      name: '売立日_テーブル.txt',
      markers: [
        '全農建値',
        '上/税抜き',
        '全国と畜頭数',
      ],
    },
    {
      name: '価格_テーブル.txt',
      markers: [
        '東京',
        'さいたま',
        '横浜',
        '明日出荷頭数',
      ],
    },
    {
      name: '大阪価格_テーブル.txt',
      markers: [
        '大阪',
        '上場頭数',
        '概況',
      ],
    },
  ];

  if (tables.length === 0) {
    throw new Error(
      'table要素が見つかりません。' +
      'Webページの構造が変更された可能性があります。'
    );
  }

  const folder = CONFIG.OUTPUT_FOLDER_ID
    ? DriveApp.getFolderById(CONFIG.OUTPUT_FOLDER_ID)
    : DriveApp.getRootFolder();

  const results = [];

  /*
   * 売立日.txt
   *
   * 出力例：
   * 2026/06/25（2026/06/25 15:33 更新）
   */
  const saleDate = extractSaleDate_(html);

  results.push(
    saveText_(
      folder,
      '売立日.txt',
      saleDate
    )
  );

  /*
   * 3つのtableを、それぞれ別ファイルに出力
   */
  targets.forEach(target => {
    const tableHtml = findTable_(
      tables,
      target.markers
    );

    if (!tableHtml) {
      throw new Error(
        target.name +
        'に対応する表が見つかりません。検索語: ' +
        target.markers.join(', ')
      );
    }

    const matrix = trimMatrix_(
      tableToMatrix_(tableHtml)
    );

    if (matrix.length === 0) {
      throw new Error(
        target.name +
        'からセルを取得できませんでした。'
      );
    }

    const tsv = toTsv_(matrix);

    results.push(
      saveText_(
        folder,
        target.name,
        tsv
      )
    );
  });

  console.log('相場データの出力が完了しました。');

  results.forEach(result => {
    console.log(
      result.name + ': ' + result.url
    );
  });
}


/**
 * WebページからHTMLを取得します。
 */
function fetchHtml_(url) {
  const response = UrlFetchApp.fetch(url, {
    method: 'get',

    followRedirects: true,

    muteHttpExceptions: true,

    headers: {
      'User-Agent':
        'Mozilla/5.0 (compatible; GoogleAppsScript)',

      'Accept-Language':
        'ja',
    },
  });

  const status = response.getResponseCode();

  if (status < 200 || status >= 300) {
    throw new Error(
      'Webページの取得に失敗しました。' +
      'HTTPステータス: ' +
      status
    );
  }

  return response.getContentText('UTF-8');
}


/**
 * 売立日と更新日時を取得します。
 *
 * 出力形式：
 * 2026/06/25（2026/06/25 15:33 更新）
 */
function extractSaleDate_(html) {
  const text = htmlToText_(html)
    .replace(/\s+/g, ' ');

  const match = text.match(
    "/売立日\s*[:：]?\s*" +
    "(\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2})\s*" +
    "[（(]\s*" +
    "(\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2})\s+" +
    "(\d{1,2}:\d{2})\s*更新\s*[）)]/"
  );

  /*
   * 上記の文字列連結を正規表現として作り直す
   */
  const saleDatePattern = new RegExp(
    '売立日\\s*[:：]?\\s*' +
    '(\\d{4}[\\/.-]\\d{1,2}[\\/.-]\\d{1,2})\\s*' +
    '[（(]\\s*' +
    '(\\d{4}[\\/.-]\\d{1,2}[\\/.-]\\d{1,2})\\s+' +
    '(\\d{1,2}:\\d{2})\\s*更新\\s*[）)]'
  );

  const saleDateMatch = text.match(
    saleDatePattern
  );

  if (!saleDateMatch) {
    throw new Error(
      '売立日または更新日時を取得できませんでした。'
    );
  }

  return (
    normalizeDate_(saleDateMatch[1]) +
    '（' +
    normalizeDate_(saleDateMatch[2]) +
    ' ' +
    normalizeTime_(saleDateMatch[3]) +
    ' 更新）'
  );
}


/**
 * 指定した見出し文字をすべて含むtableを探します。
 *
 * 「1番目のtable」のように番号だけで判定せず、
 * 見出し文字で対象を特定します。
 */
function findTable_(tables, markers) {
  const normalizedMarkers =
    markers.map(normalizeSearch_);

  const matches = tables.filter(table => {
    const text = normalizeSearch_(
      htmlToText_(table)
    );

    return normalizedMarkers.every(marker =>
      text.includes(marker)
    );
  });

  /*
   * 入れ子のtableがあった場合は、
   * より小さいtableを優先します。
   */
  matches.sort((a, b) =>
    a.length - b.length
  );

  return matches[0] || null;
}


/**
 * HTMLのtableを二次元配列へ変換します。
 *
 * rowspan・colspanにも対応します。
 *
 * 結合されたセルについては、
 * 左上セルだけに値を入れ、
 * それ以外の結合部分は空欄にします。
 */
function tableToMatrix_(tableHtml) {
  const matrix = [];
  const occupied = [];

  const rowRegex =
    /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;

  let rowMatch;
  let row = 0;

  while (
    (rowMatch = rowRegex.exec(tableHtml)) !== null
  ) {
    matrix[row] = matrix[row] || [];
    occupied[row] = occupied[row] || [];

    const cellRegex =
      /<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi;

    let cellMatch;
    let column = 0;

    while (
      (cellMatch = cellRegex.exec(rowMatch[1])) !== null
    ) {
      /*
       * 前の行のrowspanで使用済みの列を飛ばします。
       */
      while (occupied[row][column]) {
        column++;
      }

      const attributes = cellMatch[2];
      const cellHtml = cellMatch[3];

      const rowSpan = getSpan_(
        attributes,
        'rowspan'
      );

      const colSpan = getSpan_(
        attributes,
        'colspan'
      );

      const value = cellToText_(cellHtml);

      for (
        let rowOffset = 0;
        rowOffset < rowSpan;
        rowOffset++
      ) {
        const targetRow = row + rowOffset;

        matrix[targetRow] =
          matrix[targetRow] || [];

        occupied[targetRow] =
          occupied[targetRow] || [];

        for (
          let columnOffset = 0;
          columnOffset < colSpan;
          columnOffset++
        ) {
          const targetColumn =
            column + columnOffset;

          occupied[targetRow][targetColumn] =
            true;

          /*
           * 結合セルの左上
           */
          if (
            rowOffset === 0 &&
            columnOffset === 0
          ) {
            matrix[targetRow][targetColumn] =
              value;
          } else if (
            matrix[targetRow][targetColumn] ===
            undefined
          ) {
            /*
             * 左上以外の結合部分
             */
            matrix[targetRow][targetColumn] =
              '';
          }
        }
      }

      column += colSpan;
    }

    row++;
  }

  return matrix;
}


/**
 * rowspan・colspan属性の数値を取得します。
 */
function getSpan_(attributes, name) {
  const pattern = new RegExp(
    '\\b' +
    name +
    '\\s*=\\s*' +
    '(?:"(\\d+)"|\'(\\d+)\'|(\\d+))',
    'i'
  );

  const match = attributes.match(pattern);

  if (!match) {
    return 1;
  }

  const value = Number(
    match[1] ||
    match[2] ||
    match[3]
  );

  return Math.max(1, value);
}


/**
 * tableの前後にある完全な空行と、
 * 全行で空になっている末尾列を除去します。
 */
function trimMatrix_(matrix) {
  const rows = matrix.map(row =>
    row || []
  );

  const isEmptyRow = row =>
    row.every(value =>
      String(value || '').trim() === ''
    );

  while (
    rows.length > 0 &&
    isEmptyRow(rows[0])
  ) {
    rows.shift();
  }

  while (
    rows.length > 0 &&
    isEmptyRow(rows[rows.length - 1])
  ) {
    rows.pop();
  }

  let width = rows.reduce(
    (maximum, row) =>
      Math.max(maximum, row.length),
    0
  );

  while (
    width > 0 &&
    rows.every(row =>
      String(row[width - 1] || '').trim() === ''
    )
  ) {
    width--;
  }

  return rows.map(row =>
    Array.from(
      {
        length: width,
      },
      (_, index) =>
        row[index] === undefined
          ? ''
          : row[index]
    )
  );
}


/**
 * 二次元配列をタブ区切りテキストへ変換します。
 */
function toTsv_(matrix) {
  return matrix
    .map(row =>
      row
        .map(value =>
          String(value || '')
            .replace(/[\t\r\n]+/g, ' ')
            .replace(/ {2,}/g, ' ')
            .trim()
        )
        .join('\t')
    )
    .join('\r\n');
}


/**
 * tableのセル内HTMLをテキストへ変換します。
 */
function cellToText_(html) {
  return decodeEntities_(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[\s　]+/g, ' ')
    .trim();
}


/**
 * HTML全体をプレーンテキストへ変換します。
 */
function htmlToText_(html) {
  return decodeEntities_(
    html
      .replace(
        /<script\b[^>]*>[\s\S]*?<\/script>/gi,
        ''
      )
      .replace(
        /<style\b[^>]*>[\s\S]*?<\/style>/gi,
        ''
      )
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  );
}


/**
 * 使用される可能性のあるHTML実体参照を
 * 通常文字へ変換します。
 */
function decodeEntities_(text) {
  const namedEntities = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };

  return text.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,

    (all, entity) => {
      const key = entity.toLowerCase();

      if (key.startsWith('#x')) {
        const codePoint = parseInt(
          key.substring(2),
          16
        );

        return String.fromCodePoint(
          codePoint
        );
      }

      if (key.startsWith('#')) {
        const codePoint = parseInt(
          key.substring(1),
          10
        );

        return String.fromCodePoint(
          codePoint
        );
      }

      return namedEntities[key] !== undefined
        ? namedEntities[key]
        : all;
    }
  );
}


/**
 * table検索時に、空白や全角記号の違いを吸収します。
 */
function normalizeSearch_(text) {
  return String(text)
    .replace(/[\s　]+/g, '')
    .replace(/／/g, '/')
    .replace(/：/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')');
}


/**
 * 日付をyyyy/MM/dd形式へ整えます。
 */
function normalizeDate_(text) {
  const parts = text
    .replace(/[.-]/g, '/')
    .split('/');

  return (
    parts[0] +
    '/' +
    String(parts[1]).padStart(2, '0') +
    '/' +
    String(parts[2]).padStart(2, '0')
  );
}


/**
 * 時刻をHH:mm形式へ整えます。
 */
function normalizeTime_(text) {
  const parts = text.split(':');

  return (
    String(parts[0]).padStart(2, '0') +
    ':' +
    parts[1]
  );
}


/**
 * 同名ファイルが存在すれば上書きし、
 * 存在しなければ新規作成します。
 */
function saveText_(folder, name, text) {
  const content =
    (CONFIG.ADD_UTF8_BOM ? '\uFEFF' : '') +
    text;

  const files =
    folder.getFilesByName(name);

  let file;

  if (files.hasNext()) {
    file = files.next();
    file.setContent(content);
  } else {
    const blob = Utilities.newBlob(
      content,
      'text/plain',
      name
    );

    file = folder.createFile(blob);
  }

  return {
    name: name,
    url: file.getUrl(),
  };
}
