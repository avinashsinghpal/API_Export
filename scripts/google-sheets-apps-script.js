/**
 * Google Apps Script for ExportLeads
 * 
 * Instructions:
 * 1. Open Google Sheets (https://sheets.new)
 * 2. In the top menu, go to: Extensions > Apps Script
 * 3. Delete any default code in Code.gs and paste the code below.
 * 4. Click "Save" (disk icon).
 * 5. Click "Deploy" > "New deployment".
 * 6. Click the gear icon next to "Select type" and choose "Web app".
 * 7. Configuration:
 *    - Description: "ExportLeads Webhook"
 *    - Execute as: "Me" (your email)
 *    - Who has access: "Anyone" (crucial so ExportLeads can push leads without OAuth screens)
 * 8. Click "Deploy", authorize permissions when prompted.
 * 9. Copy the generated "Web app URL" (starts with https://script.google.com/macros/s/...)
 * 10. Paste it into ExportLeads: Settings > Integrations > Google Sheets Webhook URL
 *     (Or in .env.local as GOOGLE_SHEET_WEBHOOK_URL)
 */

function doPost(e) {
  var lock = LockService.getScriptLock();
  // Wait up to 30 seconds for concurrent writes
  try {
    lock.waitLock(30000);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Server busy, could not acquire lock"
    })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    
    // Default headers for comprehensive lead tracking
    var HEADERS = [
      "Company",
      "Product",
      "Contact Person",
      "Email",
      "Phone",
      "Website",
      "City",
      "State",
      "Country",
      "Buyer Type",
      "AI Classification",
      "AI Confidence",
      "Email Valid",
      "Email Status",
      "Source",
      "Created At"
    ];

    // Ensure header row exists
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
      var headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
      headerRange.setFontWeight("bold");
      headerRange.setBackground("#0F172A");
      headerRange.setFontColor("#F8FAFC");
      sheet.setFrozenRows(1);
    }

    var payload = JSON.parse(e.postData.contents);
    var leads = Array.isArray(payload) ? payload : (payload.leads ? payload.leads : [payload]);
    
    var rowsToAdd = [];
    for (var i = 0; i < leads.length; i++) {
      var l = leads[i];
      rowsToAdd.push([
        l.company || "",
        l.product || "Singing Bowls",
        l.contactName || "",
        l.email || "",
        l.phone || "",
        l.website || "",
        l.city || "",
        l.state || "",
        l.country || "United States",
        l.buyerType || "",
        l.aiClass ? l.aiClass.toUpperCase() : "UNCLASSIFIED",
        l.aiConfidence !== undefined ? Math.round(l.aiConfidence * 100) + "%" : "",
        l.emailValid === true ? "VALID" : (l.emailValid === false ? "INVALID" : "UNCHECKED"),
        l.emailStatus || "not_sent",
        l.source || "OVERTURE",
        l.createdAt || new Date().toISOString()
      ]);
    }

    if (rowsToAdd.length > 0) {
      var startRow = sheet.getLastRow() + 1;
      sheet.getRange(startRow, 1, rowsToAdd.length, HEADERS.length).setValues(rowsToAdd);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      addedCount: rowsToAdd.length
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: error.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({
    status: "ready",
    message: "ExportLeads Google Apps Script Webhook is active and waiting for POST requests."
  })).setMimeType(ContentService.MimeType.JSON);
}
