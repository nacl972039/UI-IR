package com.example.uiir

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { UiIrComposeFixture() }
    }
}

@androidx.compose.runtime.Composable
private fun UiIrComposeFixture() {
    var email by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf(false) }
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp).semantics { contentDescription = "ui-ir-interactive-form" },
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("UI-IR Interactive Form", style = MaterialTheme.typography.headlineSmall)
        OutlinedTextField(
            value = email,
            onValueChange = { email = it },
            modifier = Modifier.semantics { contentDescription = "form-email" },
            label = { Text("Email") },
        )
        Button(onClick = { submitted = true }, modifier = Modifier.semantics { contentDescription = "form-submit" }) { Text("Submit") }
        if (submitted) Text("Submitted: $email")
    }
}
