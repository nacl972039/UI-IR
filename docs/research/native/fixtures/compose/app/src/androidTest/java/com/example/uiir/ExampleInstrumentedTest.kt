package com.example.uiir

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ExampleInstrumentedTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<MainActivity>()

    @Test
    fun interactiveFormRespondsToSubmit() {
        composeRule.onNodeWithContentDescription("form-email").performTextInput("research@example.test")
        composeRule.onNodeWithContentDescription("form-submit").performClick()
        composeRule.onNodeWithText("Submitted: research@example.test").assertIsDisplayed()
        println("UI_IR_BEHAVIOR_FIXTURE=pass")
    }
}
