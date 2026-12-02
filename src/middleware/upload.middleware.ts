import multer from "multer";
import path from "path";
import fs from "fs";

export const uploadDirectory = path.join(process.cwd(), "uploads");

if (!fs.existsSync(uploadDirectory)) {
  fs.mkdirSync(uploadDirectory, {
    recursive: true,
  });
}

const allowedMimeToExtensions: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDirectory);
  },
  filename: (_req, file, cb) => {
    const timestamp = Date.now();
    const randomNumber = Math.round(Math.random() * 1_000_000);
    const extension = path.extname(file.originalname).toLowerCase();
    const safeName = path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 80);

    cb(null, `${timestamp}-${randomNumber}-${safeName || "attachment"}${extension}`);
  },
});

const fileFilter: multer.Options["fileFilter"] = (_req, file, cb) => {
  const extension = path.extname(file.originalname).toLowerCase();
  const validExtensions = allowedMimeToExtensions[file.mimetype];

  if (validExtensions && validExtensions.includes(extension)) {
    cb(null, true);
    return;
  }

  cb(new Error("Only PDF, JPG, JPEG, and PNG files are allowed"));
};

export async function verifyUploadedFileSignature(
  filePath: string,
  mimeType: string
): Promise<boolean> {
  try {
    const handle = await fs.promises.open(filePath, "r");
    try {
      const buffer = Buffer.alloc(8);
      const { bytesRead } = await handle.read(buffer, 0, 8, 0);

      if (mimeType === "application/pdf") {
        return (
          bytesRead >= 5 &&
          buffer[0] === 0x25 &&
          buffer[1] === 0x50 &&
          buffer[2] === 0x44 &&
          buffer[3] === 0x46 &&
          buffer[4] === 0x2d
        );
      }

      if (mimeType === "image/jpeg") {
        return (
          bytesRead >= 3 &&
          buffer[0] === 0xff &&
          buffer[1] === 0xd8 &&
          buffer[2] === 0xff
        );
      }

      if (mimeType === "image/png") {
        return (
          bytesRead >= 8 &&
          buffer[0] === 0x89 &&
          buffer[1] === 0x50 &&
          buffer[2] === 0x4e &&
          buffer[3] === 0x47 &&
          buffer[4] === 0x0d &&
          buffer[5] === 0x0a &&
          buffer[6] === 0x1a &&
          buffer[7] === 0x0a
        );
      }

      return false;
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

export async function removeUploadedFileSafely(filePath?: string): Promise<void> {
  if (!filePath) {
    return;
  }

  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Ignore if already removed
  }
}

export const uploadRequestAttachment = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
});
