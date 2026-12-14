import { useState, type FormEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";

type AccessKeyFormProps = {
  busy: boolean;
  error: string | null;
  onSubmit: (accessKey: string) => Promise<boolean>;
};

export function AccessKeyForm({ busy, error, onSubmit }: AccessKeyFormProps) {
  const [accessKey, setAccessKey] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await onSubmit(accessKey)) setAccessKey("");
  };

  return (
    <Box className="signin-shell">
      <Paper className="signin-card" component="form" elevation={0} onSubmit={handleSubmit}>
        <Stack spacing={2.5}>
          <Box className="brand-lockup">
            <Box className="brand-mark">T</Box>
            <Typography sx={{ fontWeight: 750 }} variant="h6">
              TruckerReach
            </Typography>
          </Box>
          <Box>
            <Typography gutterBottom sx={{ fontWeight: 750 }} variant="h4">
              Welcome back
            </Typography>
            <Typography color="text.secondary">
              Enter your private access key to continue.
            </Typography>
          </Box>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoComplete="current-password"
            autoFocus
            fullWidth
            label="Access key"
            onChange={(event) => setAccessKey(event.target.value)}
            required
            type="password"
            value={accessKey}
          />
          <Button disabled={busy} fullWidth size="large" type="submit" variant="contained">
            {busy ? "Verifying..." : "Continue"}
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}
